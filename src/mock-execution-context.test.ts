import { describe, test, expect } from 'bun:test';
import 'reflect-metadata';
import {
  createMockExecutionContext,
  Test,
  TestHttpServer,
  TestingModule,
  type MockExecutionContext,
} from './index';
import { Controller, Get, Injectable } from '@galaxy-stack/orbit-core';

@Injectable()
class GreetService {
  greet(name: string) { return `hi ${name}`; }
}

@Controller('/greet')
class GreetController {
  constructor(private readonly svc: GreetService) {}
  @Get('/:name')
  hello() { return this.svc.greet('world'); }
}

describe('createMockExecutionContext', () => {
  test('exposes the documented defaults and switchToHttp accessors', () => {
    const ctx = createMockExecutionContext();
    const req = ctx.switchToHttp().getRequest();
    expect(req.method).toBe('GET');
    expect(req.url).toBe('/');
    expect(req.headers.get('authorization')).toBeNull();
    expect(ctx.getHandler()).toBeFunction();
    expect(ctx.getClass()).toBeFunction();
    expect(ctx.getType()).toBe('http');
    expect(ctx.getArgs()[0]).toBe(req);
    expect(ctx.getArgByIndex(0)).toBe(req);
    expect(ctx.getResponse()).toBeTruthy();
  });

  test('merges method, url, headers, body, params, query and user', () => {
    const handler = () => {};
    class UsersController {}
    const ctx = createMockExecutionContext({
      method: 'post',
      url: '/users/1?page=2',
      headers: { Authorization: 'Bearer token' },
      body: { name: 'John' },
      params: { id: '1' },
      query: { page: '1' },
      user: { id: 1, email: 'test@example.com' },
      handler,
      class: UsersController,
    });

    const req = ctx.getRequest();
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/users/1?page=2');
    expect(req.headers.get('authorization')).toBe('Bearer token');
    expect(req.headers.get('AUTHORIZATION')).toBe('Bearer token');
    expect(req.headers.authorization).toBe('Bearer token');
    expect(req.headers.has('authorization')).toBe(true);
    expect([...req.headers.entries()]).toEqual([['Authorization', 'Bearer token']]);
    expect(req.body).toEqual({ name: 'John' });
    expect(req.params).toEqual({ id: '1' });
    expect(req.query).toEqual({ page: '1' });
    expect(req.user).toEqual({ id: 1, email: 'test@example.com' });
    expect(ctx.getHandler()).toBe(handler);
    expect(ctx.getClass()).toBe(UsersController);
  });

  test('accepts a Headers instance and a custom response', () => {
    const headers = new Headers({ 'x-trace': 't1' });
    const response = { statusCode: 201 };
    const ctx = createMockExecutionContext({ headers, response });
    expect(ctx.getRequest().headers.get('X-Trace')).toBe('t1');
    expect(ctx.switchToHttp().getResponse() as any).toBe(response);
  });

  test('rpc and ws switch helpers expose the body', () => {
    const ctx = createMockExecutionContext({ body: { a: 1 } });
    expect(ctx.switchToRpc().getData()).toEqual({ a: 1 });
    expect(ctx.switchToWs().getData()).toEqual({ a: 1 });
  });

  test('a guard using this context can read the bearer token', async () => {
    const ctx: MockExecutionContext = createMockExecutionContext({
      headers: { authorization: 'Bearer abc' },
    });
    expect(ctx.getRequest().headers.get('authorization')).toBe('Bearer abc');
  });
});

describe('TestingModule getService and TestHttpServer route matching', () => {
  test('getService delegates to get()', async () => {
    const mod = await Test.createTestingModule({ providers: [GreetService] }).compile();
    const svc = await mod.getService(GreetService);
    expect(svc.greet('orbit')).toBe('hi orbit');
  });

  test('createHttpServer serves routes and keeps container access', async () => {
    const mod: TestingModule = await Test.createTestingModule({
      controllers: [GreetController],
      providers: [GreetService],
    }).compile();
    const http: TestHttpServer = mod.createHttpServer();
    const res = await http.get('/greet/orbit');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('hi world');
  });
});
