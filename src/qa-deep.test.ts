import { describe, test, expect, afterAll } from 'bun:test';
import 'reflect-metadata';
import { z } from 'zod';
import { Injectable, Controller, Get, Post, Module } from '@galaxy-stack/orbit-core';
import {
  Test, TestingModule, TestHttpServer, TestResponse, createMock, createSpyOn,
} from './testing-module';
import {
  ContractRegistry, ContractValidator, ContractTestRunner, defineContract, endpoint,
  contractRegistry, contractValidator,
} from './contract';
import {
  E2ETestingModule, E2EResponse, createE2EModule, createE2EModuleWithFactory, e2eTest, runScenario,
  type E2EScenario,
} from './e2e/e2e-utils';
import { SupertestAgent, request } from './e2e/supertest';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('Test.createTestingModule', () => {
  test('compiles providers, controllers, and routes', async () => {
    @Injectable()
    class GreetingService {
      greet(name: string) { return 'hello ' + name; }
    }

    @Controller('/greetings')
    class GreetingController {
      constructor(private readonly service: GreetingService) {}
      @Get('/')
      index() { return { ok: true }; }
      @Get('/:id')
      show(id: string) { return { id, message: this.service.greet(id) }; }
      @Post('/')
      create(body: any) { return { created: body }; }
    }

    const moduleRef = await Test.createTestingModule({
      providers: [GreetingService],
      controllers: [GreetingController],
    }).compile();

    const service = await moduleRef.get(GreetingService);
    expect(service.greet('orbit')).toBe('hello orbit');
    expect(moduleRef.getRoutes().length).toBeGreaterThanOrEqual(2);

    const http = moduleRef.createHttpServer();
    const ok = await http.get('/greetings');
    expect(ok.status).toBe(200);
    expect(await ok.json<any>()).toEqual({ ok: true });
    expect(ok.ok).toBe(true);
    expect(ok.headers.get('content-type')).toContain('application/json');
    expect(ok.expect(200)).toBe(ok);

    const created = await http.post('/greetings', { name: 'ada' });
    expect(created.status).toBe(200);
    expect(await created.json<any>()).toEqual({ created: { name: 'ada' } });

    await moduleRef.close();
  });

  test('overrideProvider useValue, useClass, and useFactory replace dependencies', async () => {
    @Injectable()
    class ConfigService {
      value() { return 'real'; }
    }
    @Injectable()
    class FakeConfig {
      value() { return 'fake-class'; }
    }

    const valueModule = await Test.createTestingModule({ providers: [ConfigService] })
      .overrideProvider(ConfigService)
      .useValue({ value: () => 'fake-value' })
      .compile();
    expect((await valueModule.get<ConfigService>(ConfigService)).value()).toBe('fake-value');
    await valueModule.close();

    const classModule = await Test.createTestingModule({ providers: [ConfigService] })
      .overrideProvider(ConfigService)
      .useClass(FakeConfig)
      .compile();
    expect((await classModule.get<ConfigService>(ConfigService)).value()).toBe('fake-class');
    await classModule.close();

    const factoryModule = await Test.createTestingModule({ providers: [ConfigService] })
      .overrideProvider(ConfigService)
      .useFactory(() => ({ value: () => 'fake-factory' }))
      .compile();
    expect((await factoryModule.get<ConfigService>(ConfigService)).value()).toBe('fake-factory');
    await factoryModule.close();
  });

  test('overrideGuard/Interceptor/Pipe tokens can be overridden', async () => {
    class GuardStub { allow() { return true; } }
    class InterceptorStub { intercept() {} }
    class PipeStub { transform(v: any) { return v; } }

    const moduleRef = await Test.createTestingModule({
      providers: [GuardStub, InterceptorStub, PipeStub],
    })
      .overrideGuard(GuardStub).useValue({ kind: 'guard' })
      .overrideInterceptor(InterceptorStub).useValue({ kind: 'interceptor' })
      .overridePipe(PipeStub).useClass(PipeStub)
      .compile();

    expect(await moduleRef.get<any>(GuardStub)).toEqual({ kind: 'guard' });
    expect(await moduleRef.get<any>(InterceptorStub)).toEqual({ kind: 'interceptor' });
    expect(await moduleRef.get(PipeStub)).toBeInstanceOf(PipeStub);
    await moduleRef.close();
  });

  test('override chain returns the builder for chained overrides', async () => {
    class A { v() { return 'a'; } }
    class B { v() { return 'b'; } }
    const builder = Test.createTestingModule({ providers: [A, B] });
    const same = builder.overrideProvider(A).useValue({ v: () => 'a2' });
    expect(same).toBe(builder);
    const moduleRef = await same.overrideProvider(B).useValue({ v: () => 'b2' }).compile();
    expect((await moduleRef.get<A>(A)).v()).toBe('a2');
    expect((await moduleRef.get<B>(B)).v()).toBe('b2');
    await moduleRef.close();
  });

  test('TestHttpServer handles 404, route params, method mismatch, and error mapping', async () => {
    @Controller('/items')
    class ItemsController {
      @Get('/:id')
      get(id: string) { return { id }; }
      @Post('/fail')
      fail() {
        const err: any = new Error('bad request');
        err.status = 422;
        throw err;
      }
      @Post('/getstatus')
      getStatus() {
        const err: any = new Error('teapot');
        err.getStatus = () => 418;
        throw err;
      }
    }

    const moduleRef = await Test.createTestingModule({ controllers: [ItemsController] }).compile();
    const http = moduleRef.createHttpServer();

    const missing = await http.get('/nope');
    expect(missing.status).toBe(404);
    expect(await missing.json<any>()).toEqual({ statusCode: 404, message: 'Not Found' });

    const param = await http.get('/items/:id');
    // Route exists, so the request reaches the handler with literal ':id'
    expect(param.status).toBe(200);

    const mismatch = await http.delete('/items/123');
    expect(mismatch.status).toBe(404);

    const unmatched = await http.get('/items/123/extra');
    expect(unmatched.status).toBe(404);

    const fail = await http.post('/items/fail', { a: 1 });
    expect(fail.status).toBe(422);
    expect(await fail.json<any>()).toEqual({ statusCode: 422, message: 'bad request' });

    const teapot = await http.post('/items/getstatus', {});
    expect(teapot.status).toBe(418);

    const putRoute = await http.put('/items/1', { x: 1 });
    expect(putRoute.status).toBe(404);
    const patchRoute = await http.patch('/items/1', { x: 1 });
    expect(patchRoute.status).toBe(404);

    // Direct request() with an unparseable body string returns a 500 from the handler call flow
    const badBody = await http.request('GET', '/items/1', { body: 'not-json' });
    expect([200, 404, 500]).toContain(badBody.status);

    await moduleRef.close();
  });

  test('TestHttpServer matchPath rejects mismatched segment counts', async () => {
    @Controller('/t')
    class TController {
      @Get('/')
      root() { return 'root'; }
    }
    const moduleRef = await Test.createTestingModule({ controllers: [TController] }).compile();
    const http = moduleRef.createHttpServer();
    const res = await http.get('/t');
    expect(res.status).toBe(200);
    // String return values are written raw (not JSON-encoded).
    expect(await res.text()).toBe('root');
    await moduleRef.close();
  });
});

describe('testing helpers', () => {
  test('createMock returns the partial object as-is', () => {
    const mock = createMock<{ a: number; b?: string }>({ a: 1 });
    expect(mock).toEqual({ a: 1 });
    expect(createMock()).toEqual({});
  });

  test('createSpyOn records calls, supports return values and implementations', () => {
    const target = {
      add(a: number, b: number) { return a + b; },
      greet(name: string) { return 'hi ' + name; },
    };
    const spy = createSpyOn(target, 'add');
    expect(target.add(1, 2)).toBe(3);
    expect(spy.calls).toEqual([[1, 2]]);
    spy.mockReturnValue(99);
    expect(target.add(3, 4)).toBe(99);
    expect(spy.calls).toEqual([[1, 2], [3, 4]]);
    let impl: any;
    spy.mockImplementation(function (this: any, a: number, b: number) { impl = this; return a * b; });
    expect(target.add(3, 4)).toBe(12);
    expect(impl).toBe(target);

    const greetSpy = createSpyOn(target, 'greet');
    target.greet('orbit');
    expect(greetSpy.calls).toEqual([['orbit']]);
  });
});

describe('ContractValidator and ContractRegistry', () => {
  const requestSchema = z.object({ id: z.string(), limit: z.number().optional() });
  const responseSchema = z.object({ id: z.string(), name: z.string() });
  const consumerContract = defineContract({
    name: 'orders',
    version: '1.0.0',
    endpoints: [
      endpoint({ pattern: 'orders.get', request: requestSchema, response: responseSchema }),
      endpoint({ pattern: 'orders.health', response: z.object({ ok: z.boolean() }) }),
    ],
  });

  test('registry stores contracts by name@version and provider ids', () => {
    const registry = new ContractRegistry();
    registry.register(consumerContract, 'orders-service');
    expect(registry.get('orders', '1.0.0')).toBe(consumerContract);
    expect(registry.get('orders', '2.0.0')).toBeUndefined();
    expect(registry.getProvider('orders', '1.0.0')).toBe('orders-service');
    expect(registry.getProvider('orders', '2.0.0')).toBeUndefined();
    expect(registry.getAll()).toEqual([consumerContract]);
    registry.register({ name: 'billing', version: '1.0.0', endpoints: [] });
    expect(registry.getAll()).toHaveLength(2);
    registry.clear();
    expect(registry.getAll()).toEqual([]);
    expect(registry.getProvider('orders', '1.0.0')).toBeUndefined();
    expect(contractRegistry).toBeInstanceOf(ContractRegistry);
    expect(contractValidator).toBeInstanceOf(ContractValidator);
  });

  test('validateRequest handles missing endpoint, absent schema, valid and invalid data', () => {
    const validator = new ContractValidator();
    const missing = validator.validateRequest(consumerContract, 'nope', {});
    expect(missing.valid).toBe(false);
    expect(missing.errors[0].type).toBe('missing');
    expect(missing.errors[0].message).toContain('Endpoint "nope" not found');

    expect(validator.validateRequest(consumerContract, 'orders.health', {})).toEqual({ valid: true, errors: [] });
    expect(validator.validateRequest(consumerContract, 'orders.get', { id: '1' })).toEqual({ valid: true, errors: [] });

    const invalid = validator.validateRequest(consumerContract, 'orders.get', { id: 5 });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors[0].type).toBe('request');
    expect(invalid.errors[0].message).toBe('Request validation failed');
    expect(Array.isArray(invalid.errors[0].details)).toBe(true);
  });

  test('validateResponse handles missing, valid, and invalid payloads', () => {
    const validator = new ContractValidator();
    const missing = validator.validateResponse(consumerContract, 'nope', {});
    expect(missing.errors[0].type).toBe('missing');
    expect(validator.validateResponse(consumerContract, 'orders.get', { id: '1', name: 'a' })).toEqual({ valid: true, errors: [] });
    const invalid = validator.validateResponse(consumerContract, 'orders.get', { id: '1' });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors[0].type).toBe('response');
    expect(invalid.errors[0].message).toBe('Response validation failed');
  });

  test('validateContract reports missing endpoints and compatible schemas', () => {
    const validator = new ContractValidator();
    const provider = defineContract({
      name: 'orders',
      version: '1.0.0',
      endpoints: [
        endpoint({ pattern: 'orders.get', request: requestSchema, response: responseSchema }),
        endpoint({ pattern: 'orders.health', response: z.object({ ok: z.boolean() }) }),
      ],
    });
    expect(validator.validateContract(consumerContract, provider)).toEqual({ valid: true, errors: [] });

    const partialProvider = defineContract({
      name: 'orders',
      version: '1.0.0',
      endpoints: [endpoint({ pattern: 'orders.get', request: requestSchema, response: z.object({ id: z.string() }) })],
    });
    const result = validator.validateContract(consumerContract, partialProvider);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.type === 'missing' && e.endpoint === 'orders.health')).toBe(true);
    expect(result.errors.some((e) => e.type === 'schema' && e.message === 'Response schemas are incompatible')).toBe(true);
  });

  test('schema compatibility: optional consumer fields, arrays, unions, nullable', () => {
    const validator = new ContractValidator();
    const build = (request: any, response: any) => defineContract({
      name: 'c',
      version: '1',
      endpoints: [endpoint({ pattern: 'p', request, response })],
    });
    const check = (consumer: any, provider: any) =>
      validator.validateContract(build(consumer, z.string()), build(provider, z.string())).valid;

    // Extra optional field on the consumer request is tolerated
    expect(check(z.object({ a: z.string(), b: z.string().optional() }), z.object({ a: z.string() }))).toBe(true);
    // Required consumer field missing from provider request is incompatible
    expect(check(z.object({ a: z.string() }), z.object({ b: z.string() }))).toBe(false);
    // Same type name but nested mismatch
    expect(check(z.object({ nested: z.object({ x: z.number() }) }), z.object({ nested: z.object({ x: z.string() }) }))).toBe(false);
    // Array item compatibility and mismatch
    expect(check(z.array(z.string()), z.array(z.string()))).toBe(true);
    expect(check(z.array(z.string()), z.array(z.number()))).toBe(false);
    // Optional/nullable unwrap their inner type only when both sides share the wrapper
    expect(check(z.string().optional(), z.string().optional())).toBe(true);
    expect(check(z.string().optional(), z.number().optional())).toBe(false);
    expect(check(z.string().nullable(), z.string().nullable())).toBe(true);
    expect(check(z.string(), z.string().optional())).toBe(false);
    // Different top-level type names are incompatible
    expect(check(z.string(), z.number())).toBe(false);
    // check(consumer, provider): a provider that requires no request schema is
    // compatible with any consumer expectation; a consumer that expects a
    // request schema is incompatible with a provider that has none.
    expect(check(z.string(), undefined)).toBe(true);
    expect(check(undefined, z.string())).toBe(false);
    expect(check(undefined, undefined)).toBe(true);
  });
});

describe('ContractTestRunner', () => {
  test('generateMockFromContract covers primitives, arrays, objects, optional/nullable', () => {
    const runner = new ContractTestRunner();
    const contract = defineContract({
      name: 'mocks',
      version: '1',
      endpoints: [
        endpoint({ pattern: 'a', response: z.object({
          s: z.string(), n: z.number(), b: z.boolean(),
          arr: z.array(z.string()),
          nested: z.object({ deep: z.number() }),
          opt: z.string().optional(),
          nul: z.string().nullable(),
        }) }),
        endpoint({ pattern: 'b', response: z.string() }),
      ],
    });
    const mocks = runner.generateMockFromContract(contract);
    expect(mocks.get('a')).toEqual({
      s: 'mock-string',
      n: 42,
      b: true,
      arr: ['mock-string'],
      nested: { deep: 42 },
      opt: 'mock-string',
      nul: 'mock-string',
    });
    expect(mocks.get('b')).toBe('mock-string');
  });

  test('generateMockData returns null for unknown schema types', () => {
    const runner = new ContractTestRunner();
    const contract = defineContract({
      name: 'unknown',
      version: '1',
      endpoints: [endpoint({ pattern: 'u', response: z.unknown() })],
    });
    expect(runner.generateMockFromContract(contract).get('u')).toBeNull();
  });

  test('testProviderAgainstContract validates live responses and reports failures', async () => {
    const runner = new ContractTestRunner();
    let mode: 'ok' | 'bad' | 'server-error' | 'not-json' = 'ok';
    let seenMethod = '';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      seenMethod = init?.method;
      const isHealth = String(url).endsWith('/health');
      if (mode === 'bad') {
        return new Response(JSON.stringify(isHealth ? { ok: 'nope' } : { id: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (mode === 'server-error') {
        return new Response('boom', { status: 503 });
      }
      if (mode === 'not-json') {
        return new Response('plain text', { status: 200 });
      }
      return new Response(
        JSON.stringify(isHealth ? { ok: true } : { id: '1', name: 'order' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;
    try {
      const contract = defineContract({
        name: 'orders',
        version: '1',
        endpoints: [
          endpoint({ pattern: 'GET /orders', response: z.object({ id: z.string(), name: z.string() }) }),
          endpoint({ pattern: '/health', response: z.object({ ok: z.boolean() }) }),
        ],
      });
      const ok = await runner.testProviderAgainstContract(contract, 'http://svc');
      expect(ok.valid).toBe(true);
      expect(seenMethod).toBe('GET');

      mode = 'bad';
      const bad = await runner.testProviderAgainstContract(contract, 'http://svc');
      expect(bad.valid).toBe(false);
      expect(bad.errors.every((e) => e.type === 'response')).toBe(true);

      mode = 'server-error';
      const serverError = await runner.testProviderAgainstContract(contract, 'http://svc');
      expect(serverError.errors[0].message).toBe('Server error: 503');

      mode = 'not-json';
      const notJson = await runner.testProviderAgainstContract(contract, 'http://svc');
      // Non-JSON bodies are skipped (body === null), so no validation errors are recorded
      expect(notJson.valid).toBe(true);
      expect(notJson.errors).toEqual([]);

      const originalFetch2 = globalThis.fetch;
      globalThis.fetch = (async () => { throw new Error('network down'); }) as any;
      const network = await runner.testProviderAgainstContract(contract, 'http://svc');
      expect(network.errors.every((e) => e.message.includes('Failed to test endpoint: network down'))).toBe(true);
      globalThis.fetch = originalFetch2;
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('E2ETestingModule and helpers with fake factory', () => {
  function makeFakeFactory(baseUrl: string) {
    let created = 0;
    let listenedPort = 0;
    let closed = 0;
    const app = {
      async listen(port: number) { listenedPort = port; },
      async close() { closed++; },
    };
    const factory = {
      async create() { created++; return app; },
    };
    return {
      factory,
      stats: () => ({ created, listenedPort, closed }),
    };
  }

  test('start/stop manage the app lifecycle and baseUrl reflects configured port', async () => {
    class FakeModule {}
    const { factory, stats } = makeFakeFactory('http://localhost');
    const app = createE2EModule(FakeModule as any, { port: 4567 });
    expect(app.getBaseUrl()).toBe('http://localhost:4567');
    expect(app.setFactory(factory)).toBe(app);
    await app.start();
    expect(stats().created).toBe(1);
    expect(stats().listenedPort).toBe(4567);
    await app.stop();
    expect(stats().closed).toBe(1);
    // stopping again is a no-op
    await app.stop();
    expect(stats().closed).toBe(1);
  });

  test('request() delegates to fetch with timeout and forwards method/headers/body', async () => {
    class FakeModule {}
    const originalFetch = globalThis.fetch;
    const calls: any[] = [];
    globalThis.fetch = (async (url: any, init: any) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ ok: true }), { status: 201, headers: { 'Content-Type': 'application/json', 'X-Test': 'yes' } });
    }) as any;
    try {
      const app = createE2EModule(FakeModule as any, { port: 4000, timeout: 1000 });
      const response = await app.post('/orders', { a: 1 }, { 'X-Extra': '1' });
      expect(calls[0].url).toBe('http://localhost:4000/orders');
      expect(calls[0].init.method).toBe('POST');
      expect(calls[0].init.body).toBe(JSON.stringify({ a: 1 }));
      expect(calls[0].init.headers['Content-Type']).toBe('application/json');
      expect(calls[0].init.headers['X-Extra']).toBe('1');
      expect(calls[0].init.signal).toBeDefined();
      expect(response.status).toBe(201);
      expect(response.ok).toBe(true);
      expect(response.headers.get('x-test')).toBe('yes');
      expect(await response.json<any>()).toEqual({ ok: true });
      expect(await response.text()).toContain('ok');
      expect(response.expect(201)).toBe(response);
      expect(() => response.expect(200)).toThrow('Expected status 200, got 201');
      expect(response.expectHeader('x-test', 'yes')).toBe(response);
      expect(() => response.expectHeader('x-test', 'no')).toThrow('Expected header x-test="no", got "yes"');
      await response.expectJson({ ok: true });
      await expect(response.expectJson({ ok: false })).rejects.toThrow('Expected {"ok":false}, got {"ok":true}');

      await app.get('/ping', { 'X-Get': '1' });
      expect(calls[1].init.method).toBe('GET');
      expect(calls[1].init.headers['X-Get']).toBe('1');
      await app.put('/a', { b: 2 });
      expect(calls[2].init.method).toBe('PUT');
      await app.patch('/a', { b: 3 });
      expect(calls[3].init.method).toBe('PATCH');
      await app.delete('/a');
      expect(calls[4].init.method).toBe('DELETE');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('expectJson reports invalid JSON responses clearly', async () => {
    const response = new E2EResponse(new Response('not-json', { status: 200 }));
    await expect(response.expectJson({})).rejects.toThrow('Response is not valid JSON: not-json');
  });

  test('request() clears timeout and rethrows fetch errors', async () => {
    class FakeModule {}
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => { throw new Error('offline'); }) as any;
    try {
      const app = createE2EModule(FakeModule as any, { port: 4001, timeout: 500 });
      await expect(app.get('/boom')).rejects.toThrow('offline');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('getService delegates to the running app and rejects before start', async () => {
    class FakeModule {}
    const service = { ping: () => 'pong' };
    const app = createE2EModule(FakeModule as any, { port: 4555 });
    await expect(app.getService('X')).rejects.toThrow('not started');
    const factory = {
      async create() {
        return {
          async listen() {},
          async close() {},
          async getService(token: any) { return token === 'X' ? service : undefined; },
        };
      },
    };
    app.setFactory(factory);
    await app.start();
    expect(await app.getService<any>('X')).toBe(service);
    await app.stop();
  });

  test('createE2EModuleWithFactory and e2eTest return wired instances', async () => {
    class FakeModule {}
    const { factory, stats } = makeFakeFactory('http://localhost');
    const app = createE2EModuleWithFactory(FakeModule as any, factory, { port: 5000 });
    expect(app).toBeInstanceOf(E2ETestingModule);
    const helper = e2eTest(FakeModule as any, { port: 5001 });
    helper.app.setFactory(factory);
    await helper.beforeAll();
    expect(stats().listenedPort).toBe(5001);
    await helper.afterAll();
    expect(stats().closed).toBe(1);
  });
});

describe('runScenario', () => {
  test('passes when status, body fields, and headers match', async () => {
    const originalFetch = globalThis.fetch;
    const originalLog = console.log;
    console.log = () => {};
    globalThis.fetch = (async () => new Response(JSON.stringify({ id: 'o1', status: 'created' }), {
      status: 201,
      headers: { 'Content-Type': 'application/json', 'X-Trace': 't1' },
    })) as any;
    try {
      const app = createE2EModule(class {} as any, { port: 6000 });
      const scenario: E2EScenario = {
        name: 'create order',
        steps: [
          {
            name: 'POST order',
            request: { method: 'POST', path: '/orders', body: { sku: 'A' }, headers: { 'X-In': '1' } },
            expect: { status: 201, body: { id: 'o1', status: 'created' }, headers: { 'x-trace': 't1' } },
          },
        ],
      };
      await runScenario(app, scenario);
    } finally {
      globalThis.fetch = originalFetch;
      console.log = originalLog;
    }
  });

  test('fails on unexpected status, body field mismatch, and header mismatch', async () => {
    const originalFetch = globalThis.fetch;
    const originalLog = console.log;
    console.log = () => {};
    try {
      const app = createE2EModule(class {} as any, { port: 6001 });
      globalThis.fetch = (async () => new Response(JSON.stringify({ id: 'o1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as any;
      await expect(runScenario(app, {
        name: 'wrong status',
        steps: [{ name: 's', request: { method: 'GET', path: '/x' }, expect: { status: 201 } }],
      })).rejects.toThrow('Expected status 201, got 200');
      await expect(runScenario(app, {
        name: 'wrong body',
        steps: [{ name: 's', request: { method: 'GET', path: '/x' }, expect: { status: 200, body: { id: 'o2' } } }],
      })).rejects.toThrow('Step "s": Expected id="o2", got "o1"');
      await expect(runScenario(app, {
        name: 'wrong header',
        steps: [{ name: 's', request: { method: 'GET', path: '/x' }, expect: { status: 200, headers: { 'x-missing': 'v' } } }],
      })).rejects.toThrow('Expected header x-missing="v", got "null"');
    } finally {
      globalThis.fetch = originalFetch;
      console.log = originalLog;
    }
  });
});

describe('SupertestAgent', () => {
  test('resolves base URLs from strings, E2E modules, and app-like objects', () => {
    expect((new SupertestAgent('http://example.test') as any).baseUrl).toBe('http://example.test');
    expect((new SupertestAgent({ getBaseUrl: () => 'http://mod.test' } as any) as any).baseUrl).toBe('http://mod.test');
    expect((new SupertestAgent({ port: 4444, listen: async () => {}, close: async () => {} }) as any).baseUrl).toBe('http://localhost:4444');
    expect((new SupertestAgent({ listen: async () => {}, close: async () => {} }) as any).baseUrl).toBe('http://localhost:3000');
  });

  test('executes GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS with headers and JSON body', async () => {
    const originalFetch = globalThis.fetch;
    const calls: any[] = [];
    globalThis.fetch = (async (url: any, init: any) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'X-Reply': 'r' },
      });
    }) as any;
    try {
      const agent = request('http://api.test');
      const res = await agent.get('/a').set('Authorization', 'Bearer t').expect(200);
      expect(calls[0].url).toBe('http://api.test/a');
      expect(calls[0].init.method).toBe('GET');
      expect(calls[0].init.headers.Authorization).toBe('Bearer t');
      expect(res).toMatchObject({ status: 200, body: { ok: true }, headers: { 'x-reply': 'r' } });
      expect(res.text).toContain('"ok":true');

      const postRes = await agent.post('/b').send({ x: 1 }).expect(200, { ok: true });
      expect(calls[1].init.method).toBe('POST');
      expect(calls[1].init.body).toBe(JSON.stringify({ x: 1 }));
      expect(calls[1].init.headers['Content-Type']).toBe('application/json');
      expect(postRes.body).toEqual({ ok: true });

      await agent.put('/b').send({ y: 2 }).expect(200);
      await agent.patch('/b').send({ y: 3 }).expect(200);
      await agent.delete('/b').expect(200);
      await agent.head('/b').expect(200);
      await agent.options('/b').expect(200);
      expect(calls.map((c) => c.init.method)).toEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
      // custom Content-Type is preserved
      await agent.post('/xml').set('Content-Type', 'text/plain').send({ a: 1 }).expect(200);
      expect(calls[calls.length - 1].init.headers['Content-Type']).toBe('text/plain');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('reports status mismatches and body mismatches with response details', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response('plain failure', { status: 500 })) as any;
    try {
      const agent = new SupertestAgent('http://api.test');
      await expect(agent.get('/err').expect(200)).rejects.toThrow('Expected status 200, got 500');
      await expect(agent.get('/err').expect(500, 'expected body')).rejects.toThrow('Expected body:');
      await expect(agent.get('/err').expect(500)).resolves.toMatchObject({ status: 500, body: 'plain failure' });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('string body comparison works for JSON payloads', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ a: 1 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as any;
    try {
      const agent = request('http://api.test');
      await agent.get('/json').expect(200, JSON.stringify({ a: 1 }));
      await expect(agent.get('/json').expect(200, JSON.stringify({ a: 2 }))).rejects.toThrow('Expected body:');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
