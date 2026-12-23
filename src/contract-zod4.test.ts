import { describe, test, expect } from 'bun:test';
import { z } from 'zod';
import {
  ContractTestRunner,
  ContractValidator,
  defineContract,
  endpoint,
} from './contract';

function contractWith(request: any, response: any) {
  return defineContract({
    name: 'zod4-contract',
    version: '1.0.0',
    endpoints: [endpoint({ pattern: 'POST /items', request, response })],
  });
}

describe('contract introspection — Zod 4 schemas', () => {
  const validator = new ContractValidator();

  test('validates requests/responses with Zod 4 safeParse and issue details', () => {
    const contract = contractWith(
      z.object({ name: z.string(), qty: z.number().int() }),
      z.object({ id: z.string(), ok: z.boolean() })
    );
    expect(validator.validateRequest(contract, 'POST /items', { name: 'a', qty: 1 })).toEqual({
      valid: true,
      errors: [],
    });
    const badRequest = validator.validateRequest(contract, 'POST /items', { name: 1, qty: 'x' });
    expect(badRequest.valid).toBe(false);
    expect(badRequest.errors[0].type).toBe('request');
    // Zod 4 puts issues on error.issues (Zod 3 used error.errors); both are surfaced.
    expect(Array.isArray(badRequest.errors[0].details)).toBe(true);
    expect((badRequest.errors[0].details as any[]).length).toBeGreaterThan(0);
    expect((badRequest.errors[0].details as any[])[0].message).toBeTruthy();

    expect(validator.validateResponse(contract, 'POST /items', { id: 'i1', ok: true })).toEqual({
      valid: true,
      errors: [],
    });
    expect(validator.validateResponse(contract, 'POST /items', { id: 1 }).valid).toBe(false);
  });

  test('compares object shapes, nested objects, arrays, optional/nullable/default wrappers', () => {
    const compatible = (consumer: any, provider: any) =>
      validator.validateContract(
        contractWith(consumer, z.string()),
        contractWith(provider, z.string())
      ).valid;

    // Zod 4 object shape access (_zod.def.shape held as an object)
    expect(
      compatible(
        z.object({ id: z.string(), note: z.string().optional() }),
        z.object({ id: z.string() })
      )
    ).toBe(true);
    // A provider request field that is required but absent from the consumer's
    // request schema is incompatible; an optional provider field is fine.
    expect(
      compatible(z.object({ id: z.string() }), z.object({ id: z.string(), extra: z.number() }))
    ).toBe(false);
    expect(
      compatible(
        z.object({ id: z.string() }),
        z.object({ id: z.string(), extra: z.number().optional() })
      )
    ).toBe(true);
    // Missing required field
    expect(
      compatible(z.object({ id: z.string() }), z.object({ other: z.string() }))
    ).toBe(false);
    // Response direction: the provider may return extra fields, but every field
    // the consumer expects in the response must be present in the provider's.
    const responseCheck = (consumerResponse: any, providerResponse: any) =>
      validator.validateContract(
        contractWith(z.string(), consumerResponse),
        contractWith(z.string(), providerResponse)
      ).valid;
    expect(
      responseCheck(
        z.object({ id: z.string() }),
        z.object({ id: z.string(), extra: z.number() })
      )
    ).toBe(true);
    expect(
      responseCheck(
        z.object({ id: z.string(), extra: z.number() }),
        z.object({ id: z.string() })
      )
    ).toBe(false);
    expect(
      responseCheck(
        z.object({ id: z.string(), extra: z.number().optional() }),
        z.object({ id: z.string() })
      )
    ).toBe(true);
    // Nested object schema mismatch
    expect(
      compatible(
        z.object({ nested: z.object({ x: z.number() }) }),
        z.object({ nested: z.object({ x: z.string() }) })
      )
    ).toBe(false);
    expect(
      compatible(
        z.object({ nested: z.object({ x: z.number(), y: z.string().optional() }) }),
        z.object({ nested: z.object({ x: z.number() }) })
      )
    ).toBe(true);

    // Arrays: zod 4 stores the element at _zod.def.element
    expect(compatible(z.array(z.string()), z.array(z.string()))).toBe(true);
    expect(compatible(z.array(z.string()), z.array(z.number()))).toBe(false);
    expect(
      compatible(z.array(z.object({ id: z.string() })), z.array(z.object({ id: z.string() })))
    ).toBe(true);
    expect(
      compatible(z.array(z.object({ id: z.string() })), z.array(z.object({ id: z.number() })))
    ).toBe(false);

    // Wrappers (optional / nullable / default) unwrap innerType
    expect(compatible(z.string().optional(), z.string().optional())).toBe(true);
    expect(compatible(z.string().optional(), z.number().optional())).toBe(false);
    expect(compatible(z.string().nullable(), z.string().nullable())).toBe(true);
    expect(compatible(z.string().nullable(), z.number().nullable())).toBe(false);
    expect(compatible(z.string().default('a'), z.string().default('b'))).toBe(true);
    expect(compatible(z.string().default('a'), z.number().default(0))).toBe(false);
    // Top-level wrapper kinds must match exactly (pre-existing contract rule):
    // optional/nullable/default only unwrap when both sides share the wrapper.
    expect(compatible(z.string(), z.string().optional())).toBe(false);
    expect(compatible(z.string().optional(), z.string())).toBe(false);
    expect(compatible(z.string().optional(), z.number().optional())).toBe(false);
    // Different primitive types
    expect(compatible(z.string(), z.number())).toBe(false);
    expect(compatible(z.boolean(), z.boolean())).toBe(true);
  });

  test('generateMockFromContract walks Zod 4 objects, arrays, wrappers and nested schemas', () => {
    const runner = new ContractTestRunner();
    const contract = defineContract({
      name: 'mocks',
      version: '1',
      endpoints: [
        endpoint({
          pattern: 'a',
          response: z.object({
            s: z.string(),
            n: z.number(),
            b: z.boolean(),
            arr: z.array(z.string()),
            nested: z.object({ deep: z.number() }),
            opt: z.string().optional(),
            nul: z.string().nullable(),
            def: z.string().default('x'),
          }),
        }),
        endpoint({ pattern: 'b', response: z.string() }),
        endpoint({ pattern: 'c', response: z.array(z.number()) }),
        endpoint({ pattern: 'd', response: z.unknown() }),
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
      def: 'mock-string',
    });
    expect(mocks.get('b')).toBe('mock-string');
    expect(mocks.get('c')).toEqual([42]);
    expect(mocks.get('d')).toBeNull();
  });

  test('legacy Zod 3 shape introspection still works (fallback path)', () => {
    // Minimal Zod 3-style schema objects: _def.typeName + shape() + array type.
    const string3 = { _def: { typeName: 'ZodString' } };
    const number3 = { _def: { typeName: 'ZodNumber' } };
    const bool3 = { _def: { typeName: 'ZodBoolean' } };
    const optional3 = (inner: any) => ({ _def: { typeName: 'ZodOptional', innerType: inner } });
    const nullable3 = (inner: any) => ({ _def: { typeName: 'ZodNullable', innerType: inner } });
    const array3 = (element: any) => ({ _def: { typeName: 'ZodArray', type: element } });
    const object3 = (shape: Record<string, any>) => ({ _def: { typeName: 'ZodObject', shape: () => shape } });

    // Compatibility through the legacy branch
    expect(
      validator.validateContract(
        contractWith(object3({ a: string3, b: optional3(string3) }), array3(string3)),
        contractWith(object3({ a: string3 }), array3(string3))
      ).valid
    ).toBe(true);
    expect(
      validator.validateContract(
        contractWith(object3({ a: string3 }), array3(string3)),
        contractWith(object3({ a: number3 }), array3(string3))
      ).valid
    ).toBe(false);
    expect(
      validator.validateContract(
        contractWith(string3, nullable3(array3(number3))),
        contractWith(string3, nullable3(array3(string3)))
      ).valid
    ).toBe(false);

    // Mock generation through the fallback branch (runner only inspects schema)
    const runner = new ContractTestRunner();
    const legacyContract = defineContract({
      name: 'legacy',
      version: '1',
      endpoints: [
        endpoint({
          pattern: 'l',
          response: object3({
            s: string3,
            n: number3,
            b: bool3,
            arr: array3(string3),
            opt: optional3(string3),
            nul: nullable3(number3),
          }) as any,
        }),
      ],
    });
    expect(runner.generateMockFromContract(legacyContract).get('l')).toEqual({
      s: 'mock-string',
      n: 42,
      b: true,
      arr: ['mock-string'],
      opt: 'mock-string',
      nul: 42,
    });
  });

  test('unrecognized schema objects are reported as incompatible instead of throwing', () => {
    const weird = { notASchema: true };
    expect(
      validator.validateContract(contractWith(z.string(), z.string()), contractWith(weird as any, z.string())).valid
    ).toBe(false);
    expect(
      validator.validateContract(contractWith(z.string(), z.string()), contractWith(z.string(), weird as any)).valid
    ).toBe(false);
    // The test runner treats unknown response schemas as null mocks.
    const runner = new ContractTestRunner();
    const contract = defineContract({
      name: 'weird',
      version: '1',
      endpoints: [endpoint({ pattern: 'w', response: weird as any })],
    });
    expect(runner.generateMockFromContract(contract).get('w')).toBeNull();
  });
});
