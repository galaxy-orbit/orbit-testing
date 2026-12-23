# @galaxy-stack/orbit-testing

[![npm version](https://img.shields.io/npm/v/@galaxy-stack/orbit-testing.svg)](https://www.npmjs.com/package/@galaxy-stack/orbit-testing)
[![docs](https://img.shields.io/badge/docs-galaxy--orbit--framework.vercel.app-blue)](https://galaxy-orbit-framework.vercel.app)

Part of the [Orbit framework](https://github.com/galaxy-orbit/packages) — a NestJS-style backend framework for [Bun](https://bun.sh).

## Installation

```bash
bun add @galaxy-stack/orbit-testing
```
## Mô tả
Testing utilities cho Orbit framework với mock module builder và HTTP testing helpers.

## Tính năng chính

### 1. Test Module Builder
```typescript
import { Test, TestingModule } from '@galaxy-stack/orbit-testing';

describe('UserService', () => {
  let service: UserService;
  let module: TestingModule;

  beforeEach(async () => {
    module = await Test.createTestingModule({
      providers: [
        UserService,
        {
          provide: DatabaseService,
          useValue: createMock<DatabaseService>(),
        },
      ],
    }).compile();

    service = module.get(UserService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
```

### 2. HTTP Testing
```typescript
import { Test, TestHttpServer } from '@galaxy-stack/orbit-testing';

describe('UserController', () => {
  let app: TestHttpServer;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [UserController],
      providers: [UserService],
    }).compile();

    app = module.createHttpServer();
  });

  it('GET /users', async () => {
    const response = await app.get('/users');
    
    expect(response.status).toBe(200);
    expect(response.body).toBeArray();
  });

  it('POST /users', async () => {
    const response = await app
      .post('/users')
      .send({ name: 'John', email: 'john@example.com' });
    
    expect(response.status).toBe(201);
    expect(response.body.name).toBe('John');
  });
});
```

### 3. Mock Helpers
```typescript
import { createMock, createSpyOn } from '@galaxy-stack/orbit-testing';

// Auto-mock all methods
const mockService = createMock<UserService>();
mockService.findOne.mockResolvedValue({ id: 1, name: 'John' });

// Spy on specific method
const spy = createSpyOn(service, 'findOne');
spy.mockResolvedValue({ id: 1 });

await service.findOne(1);
expect(spy).toHaveBeenCalledWith(1);
```

## Provider Overrides

```typescript
const module = await Test.createTestingModule({
  imports: [AppModule],
})
  .overrideProvider(DatabaseService)
  .useValue(mockDatabaseService)
  
  .overrideGuard(AuthGuard)
  .useValue({ canActivate: () => true })
  
  .overridePipe(ValidationPipe)
  .useValue({ transform: (value) => value })
  
  .compile();
```

## TestResponse

```typescript
interface TestResponse {
  status: number;
  headers: Headers;
  body: any;
  text: string;
  
  expect(status: number): TestResponse;
  expectHeader(name: string, value: string): TestResponse;
  expectBody(expected: any): TestResponse;
}
```

## Integration Testing

```typescript
describe('App (e2e)', () => {
  let app: TestHttpServer;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = module.createHttpServer();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('/ (GET)', async () => {
    const response = await app.get('/');
    expect(response.status).toBe(200);
  });
});
```

## Test Configuration

```typescript
// bun.test.ts
export default {
  testTimeout: 10000,
  bail: true,
  coverage: {
    enabled: true,
    threshold: {
      lines: 80,
      functions: 80,
      branches: 80,
    },
  },
};
```

## Contract Testing

`@galaxy-stack/orbit-testing` cung cấp contract testing dựa trên Zod schema:

```typescript
import { z } from 'zod';
import {
  ContractTestRunner,
  ContractValidator,
  defineContract,
  endpoint,
} from '@galaxy-stack/orbit-testing';

const contract = defineContract({
  name: 'users',
  version: '1.0.0',
  endpoints: [
    endpoint({
      pattern: 'POST /users',
      request: z.object({ name: z.string(), email: z.string() }),
      response: z.object({ id: z.string(), name: z.string() }),
    }),
  ],
});

const validator = new ContractValidator();
validator.validateRequest(contract, 'POST /users', { name: 'A', email: 'a@b.c' });
// { valid: true, errors: [] }
validator.validateResponse(contract, 'POST /users', { id: 1 });
// { valid: false, errors: [{ endpoint: 'POST /users', type: 'response', ... }] }

// So sánh schema consumer/provider (kiểu dữ liệu, field bắt buộc, wrapper optional/nullable/default)
validator.validateContract(consumerContract, providerContract);
// { valid: boolean, errors: [...] }

// Chạy contract test với HTTP provider thực tế
const runner = new ContractTestRunner();
await runner.testProviderAgainstContract(contract, 'http://localhost:3000');

// Sinh mock data từ response schema
runner.generateMockFromContract(contract); // Map<'POST /users', { id: 'mock-string', name: 'mock-string' }>
```

### Zod 4

Package dùng **Zod 4** (`zod: ^4.6.6`). Contract introspection đọc schema qua `_zod.def` của Zod 4
(`def.type`, `def.shape` dạng object, `def.element`, `def.innerType`, ...) và **vẫn hỗ trợ schema
Zod 3** qua fallback `_def.typeName` (shape dạng function, array element ở `_def.type`).
Nhờ vậy contract viết bằng Zod 3 vẫn được kiểm tra như trước khi nâng cấp.

- `validateRequest` / `validateResponse` dùng `safeParse`: Zod 4 trả `error.issues`, Zod 3 trả
  `error.errors`; kết quả đều nằm trong `errors[0].details` và message lỗi được trả về.
- `generateMockFromContract` sinh dữ liệu mẫu cho `string` (`'mock-string'`), `number` (`42`),
  `boolean` (`true`), `array` (`[mock]`), `object` (đệ quy), và unwrap `optional`/`nullable`/`default`.
  Các loại khác (`union`, `literal`, `enum`, `record`, `tuple`, `unknown`) trả `null` (chưa sinh mock).
- `validateContract` so sánh theo hướng request/response: object key, array element, wrapper
  optional/nullable/default, nested object. Provider request có field bắt buộc mà consumer không khai báo
  là không tương thích; response thì provider được phép trả thêm field.

### Giới hạn

- Sinh mock chỉ hỗ trợ các kind trên (`string`, `number`, `boolean`, `array`, `object`, wrapper
  `optional`/`nullable`/`default`). Các kind khác trả `null`.
- `validateContract` so khớp theo cấu trúc field/kind/wrapper; không kiểm tra ràng buộc giá trị
  (min/max/regex/refine) hay default value.
- Schema không nhận diện được (không phải Zod 3/4) được báo là không tương thích thay vì throw.
