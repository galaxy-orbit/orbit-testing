import type { ZodType } from 'zod';

/**
 * Schema introspection helpers that understand both Zod 4 and Zod 3 schemas.
 *
 * Zod 4 stores the definition at `schema._zod.def` with a lower-case `type`
 * (`'object'`, `'array'`, `'optional'`, `'nullable'`, ...), an object `shape`
 * for objects and `element` for arrays. Zod 3 stores it at `schema._def` with a
 * `typeName` (`'ZodObject'`, ...), a `shape()` function and `type` as the array
 * element. Both layouts are supported so contract validation works with either
 * installed major version.
 */
type SchemaKind =
  | 'object'
  | 'array'
  | 'optional'
  | 'nullable'
  | 'default'
  | 'string'
  | 'number'
  | 'boolean'
  | 'union'
  | 'literal'
  | 'enum'
  | 'record'
  | 'tuple'
  | 'unknown'
  | 'any'
  | 'never'
  | 'null'
  | 'undefined'
  | 'void'
  | 'date'
  | 'bigint'
  | 'custom'
  | 'lazy'
  | 'pipe'
  | 'transform'
  | 'other';

const ZOD3_KIND_BY_TYPE_NAME: Record<string, SchemaKind> = {
  ZodObject: 'object',
  ZodArray: 'array',
  ZodOptional: 'optional',
  ZodNullable: 'nullable',
  ZodDefault: 'default',
  ZodString: 'string',
  ZodNumber: 'number',
  ZodBoolean: 'boolean',
  ZodUnion: 'union',
  ZodLiteral: 'literal',
  ZodEnum: 'enum',
  ZodNativeEnum: 'enum',
  ZodRecord: 'record',
  ZodTuple: 'tuple',
  ZodUnknown: 'unknown',
  ZodAny: 'any',
  ZodNever: 'never',
  ZodNull: 'null',
  ZodUndefined: 'undefined',
  ZodVoid: 'void',
  ZodDate: 'date',
  ZodBigInt: 'bigint',
  ZodEffects: 'transform',
  ZodLazy: 'lazy',
};

/** Map a Zod 4 `_zod.def.type` value onto our canonical kind. */
function normalizeZod4Type(type: string): SchemaKind {
  switch (type) {
    case 'object':
      return 'object';
    case 'array':
      return 'array';
    case 'optional':
      return 'optional';
    case 'nullable':
      return 'nullable';
    case 'default':
    case 'prefault':
      return 'default';
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'union':
      return 'union';
    case 'literal':
      return 'literal';
    case 'enum':
      return 'enum';
    case 'record':
      return 'record';
    case 'tuple':
      return 'tuple';
    case 'unknown':
      return 'unknown';
    case 'any':
      return 'any';
    case 'never':
      return 'never';
    case 'null':
      return 'null';
    case 'undefined':
      return 'undefined';
    case 'void':
      return 'void';
    case 'date':
      return 'date';
    case 'bigint':
      return 'bigint';
    case 'lazy':
      return 'lazy';
    case 'pipe':
    case 'transform':
    case 'catch':
    case 'readonly':
    case 'nonoptional':
      return 'transform';
    default:
      return 'other';
  }
}

/** Raw definition object (`_zod.def` on Zod 4, `_def` on Zod 3). */
function schemaDef(schema: any): any {
  if (!schema || typeof schema !== 'object') return undefined;
  const zod4Def = schema._zod?.def;
  if (zod4Def && typeof zod4Def === 'object') return zod4Def;
  return schema._def;
}

/** Canonical kind of a schema, or undefined when it is not a recognized schema. */
function schemaKind(schema: any): SchemaKind | undefined {
  const def = schemaDef(schema);
  if (!def || typeof def !== 'object') return undefined;

  const zod4Type = schema?._zod?.def?.type ?? (typeof def.type === 'string' ? def.type : undefined);
  if (typeof zod4Type === 'string') return normalizeZod4Type(zod4Type);

  if (typeof def.typeName === 'string') {
    return ZOD3_KIND_BY_TYPE_NAME[def.typeName] ?? 'other';
  }
  return undefined;
}

/** Field map of an object schema (Zod 4 object `shape`, Zod 3 `shape()`). */
function schemaShape(schema: any): Record<string, any> {
  const def = schemaDef(schema);
  const rawShape = def?.shape ?? schema?.shape;
  if (typeof rawShape === 'function') {
    try {
      return rawShape.call(schema) ?? {};
    } catch {
      return {};
    }
  }
  return rawShape && typeof rawShape === 'object' ? rawShape : {};
}

/** Element schema of an array (Zod 4 `element`, Zod 3 `type`). */
function schemaArrayElement(schema: any): any {
  const def = schemaDef(schema);
  if (!def) return undefined;
  if (def.element && typeof def.element === 'object') return def.element;
  return def.type && typeof def.type === 'object' ? def.type : undefined;
}

/** Inner schema of a wrapper (optional / nullable / default / prefault). */
function schemaInnerType(schema: any): any {
  const def = schemaDef(schema);
  if (!def) return undefined;
  return def.innerType ?? def.type;
}

function isOptionalSchema(schema: any): boolean {
  const kind = schemaKind(schema);
  return kind === 'optional' || kind === 'default';
}

export interface ContractDefinition {
  name: string;
  version: string;
  endpoints: EndpointContract[];
}

export interface EndpointContract {
  pattern: string;
  description?: string;
  request?: ZodType;
  response: ZodType;
  errors?: Record<string, ZodType>;
}

export interface ContractValidationResult {
  valid: boolean;
  errors: ContractError[];
}

export interface ContractError {
  endpoint: string;
  type: 'request' | 'response' | 'missing' | 'schema';
  message: string;
  details?: unknown;
}

export class ContractRegistry {
  private contracts: Map<string, ContractDefinition> = new Map();
  private providers: Map<string, string> = new Map();

  register(contract: ContractDefinition, providerId?: string): void {
    const key = `${contract.name}@${contract.version}`;
    this.contracts.set(key, contract);
    
    if (providerId) {
      this.providers.set(key, providerId);
    }
  }

  get(name: string, version: string): ContractDefinition | undefined {
    return this.contracts.get(`${name}@${version}`);
  }

  getAll(): ContractDefinition[] {
    return Array.from(this.contracts.values());
  }

  getProvider(name: string, version: string): string | undefined {
    return this.providers.get(`${name}@${version}`);
  }

  clear(): void {
    this.contracts.clear();
    this.providers.clear();
  }
}

export class ContractValidator {
  private registry: ContractRegistry;

  constructor(registry?: ContractRegistry) {
    this.registry = registry || new ContractRegistry();
  }

  validateRequest(
    contract: ContractDefinition,
    pattern: string,
    data: unknown
  ): ContractValidationResult {
    const endpoint = contract.endpoints.find((e) => e.pattern === pattern);
    
    if (!endpoint) {
      return {
        valid: false,
        errors: [{
          endpoint: pattern,
          type: 'missing',
          message: `Endpoint "${pattern}" not found in contract "${contract.name}"`,
        }],
      };
    }

    if (!endpoint.request) {
      return { valid: true, errors: [] };
    }

    const result = endpoint.request.safeParse(data);
    
    if (!result.success) {
      return {
        valid: false,
        errors: [{
          endpoint: pattern,
          type: 'request',
          message: 'Request validation failed',
          details: result.error.issues,
        }],
      };
    }

    return { valid: true, errors: [] };
  }

  validateResponse(
    contract: ContractDefinition,
    pattern: string,
    data: unknown
  ): ContractValidationResult {
    const endpoint = contract.endpoints.find((e) => e.pattern === pattern);
    
    if (!endpoint) {
      return {
        valid: false,
        errors: [{
          endpoint: pattern,
          type: 'missing',
          message: `Endpoint "${pattern}" not found in contract "${contract.name}"`,
        }],
      };
    }

    const result = endpoint.response.safeParse(data);
    
    if (!result.success) {
      return {
        valid: false,
        errors: [{
          endpoint: pattern,
          type: 'response',
          message: 'Response validation failed',
          details: result.error.issues,
        }],
      };
    }

    return { valid: true, errors: [] };
  }

  validateContract(
    consumer: ContractDefinition,
    provider: ContractDefinition
  ): ContractValidationResult {
    const errors: ContractError[] = [];

    for (const consumerEndpoint of consumer.endpoints) {
      const providerEndpoint = provider.endpoints.find(
        (e) => e.pattern === consumerEndpoint.pattern
      );

      if (!providerEndpoint) {
        errors.push({
          endpoint: consumerEndpoint.pattern,
          type: 'missing',
          message: `Provider does not implement endpoint "${consumerEndpoint.pattern}"`,
        });
        continue;
      }

      const requestCompatible = this.schemasCompatible(
        consumerEndpoint.request,
        providerEndpoint.request
      );

      if (!requestCompatible) {
        errors.push({
          endpoint: consumerEndpoint.pattern,
          type: 'schema',
          message: 'Request schemas are incompatible',
        });
      }

      const responseCompatible = this.schemasCompatible(
        providerEndpoint.response,
        consumerEndpoint.response
      );

      if (!responseCompatible) {
        errors.push({
          endpoint: consumerEndpoint.pattern,
          type: 'schema',
          message: 'Response schemas are incompatible',
        });
      }
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  private schemasCompatible(
    producer: ZodType | undefined,
    consumer: ZodType | undefined
  ): boolean {
    if (!consumer) return true;
    if (!producer) return false;

    const producerKind = schemaKind(producer);
    const consumerKind = schemaKind(consumer);
    if (!producerKind || !consumerKind) return false;
    if (producerKind !== consumerKind) return false;

    if (producerKind === 'object') {
      const producerShape = schemaShape(producer);
      const consumerShape = schemaShape(consumer);

      for (const key of Object.keys(consumerShape)) {
        if (!(key in producerShape)) {
          // A consumer field missing from the provider is tolerated only when
          // the consumer marks it optional (or defaulted).
          const consumerField = consumerShape[key];
          if (!isOptionalSchema(consumerField)) return false;
        } else if (!this.schemasCompatible(producerShape[key], consumerShape[key])) {
          return false;
        }
      }
      return true;
    }

    if (producerKind === 'array') {
      return this.schemasCompatible(
        schemaArrayElement(producer),
        schemaArrayElement(consumer)
      );
    }

    if (
      producerKind === 'optional' ||
      producerKind === 'nullable' ||
      producerKind === 'default'
    ) {
      return this.schemasCompatible(
        schemaInnerType(producer),
        schemaInnerType(consumer)
      );
    }

    return true;
  }
}

export function defineContract(definition: ContractDefinition): ContractDefinition {
  return definition;
}

export function endpoint<
  TRequest extends ZodType | undefined,
  TResponse extends ZodType
>(config: {
  pattern: string;
  description?: string;
  request?: TRequest;
  response: TResponse;
  errors?: Record<string, ZodType>;
}): EndpointContract {
  return config;
}

export class ContractTestRunner {
  private validator: ContractValidator;

  constructor(validator?: ContractValidator) {
    this.validator = validator || new ContractValidator();
  }

  async testProviderAgainstContract(
    contract: ContractDefinition,
    baseUrl: string
  ): Promise<ContractValidationResult> {
    const errors: ContractError[] = [];

    for (const ep of contract.endpoints) {
      try {
        const [method, path] = this.parsePattern(ep.pattern);
        const url = `${baseUrl}${path}`;
        
        const response = await fetch(url, { method });
        
        if (!response.ok && response.status >= 500) {
          errors.push({
            endpoint: ep.pattern,
            type: 'response',
            message: `Server error: ${response.status}`,
          });
          continue;
        }

        const body = await response.json().catch(() => null);
        
        if (body !== null) {
          const validation = this.validator.validateResponse(contract, ep.pattern, body);
          errors.push(...validation.errors);
        }
      } catch (error: any) {
        errors.push({
          endpoint: ep.pattern,
          type: 'response',
          message: `Failed to test endpoint: ${error.message}`,
        });
      }
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  private parsePattern(pattern: string): [string, string] {
    const parts = pattern.split(' ');
    if (parts.length === 2) {
      return [parts[0], parts[1]];
    }
    return ['GET', pattern];
  }

  generateMockFromContract(contract: ContractDefinition): Map<string, unknown> {
    const mocks = new Map<string, unknown>();

    for (const ep of contract.endpoints) {
      const mockData = this.generateMockData(ep.response);
      mocks.set(ep.pattern, mockData);
    }

    return mocks;
  }

  private generateMockData(schema: ZodType): unknown {
    switch (schemaKind(schema)) {
      case 'string':
        return 'mock-string';
      case 'number':
        return 42;
      case 'boolean':
        return true;
      case 'array': {
        const element = schemaArrayElement(schema);
        return element ? [this.generateMockData(element)] : [];
      }
      case 'object': {
        const obj: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(schemaShape(schema))) {
          obj[key] = this.generateMockData(value as ZodType);
        }
        return obj;
      }
      case 'optional':
      case 'nullable':
      case 'default': {
        const inner = schemaInnerType(schema);
        return inner ? this.generateMockData(inner) : null;
      }
      default:
        return null;
    }
  }
}

export const contractRegistry = new ContractRegistry();
export const contractValidator = new ContractValidator(contractRegistry);
