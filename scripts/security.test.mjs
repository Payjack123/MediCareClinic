/**
 * ============================================================================
 * BỘ KIỂM THỬ BẢO MẬT TỰ ĐỘNG (OWASP TOP 10, PHIÊN HMAC, PHÂN QUYỀN RBAC)
 * ============================================================================
 * Chạy bằng lệnh: npm run test:security (hoặc node --test scripts/security.test.mjs)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import bcrypt from 'bcryptjs';

const requireDependency = createRequire(import.meta.url);
const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadModule(relativePath, dependencies = {}) {
  const filename = path.join(projectDirectory, relativePath);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  const compiledModule = { exports: {} };
  const execute = vm.runInThisContext(`(function(require, module, exports) { ${source}\n})`, { filename });
  execute(
    (name) => (Object.hasOwn(dependencies, name) ? dependencies[name] : requireDependency(name)),
    compiledModule,
    compiledModule.exports
  );
  return compiledModule.exports;
}

const sessionMod = loadModule('lib/session.ts');
const rbacMod = loadModule('lib/rbac.ts');

// ----------------------------------------------------------------------------
// 1. KIỂM THỬ CHỮ KÝ PHIÊN HMAC-SHA256 (OWASP A07)
// ----------------------------------------------------------------------------
test('OWASP A07: valid HMAC-signed session token verifies uid and role', async () => {
  const token = await sessionMod.createSessionToken(42, 'PATIENT', 3600);
  const payload = await sessionMod.verifySessionToken(token);
  assert.ok(payload);
  assert.equal(payload.uid, 42);
  assert.equal(payload.role, 'patient');
});

test('OWASP A07: tampered payload (changing uid or escalating role to admin) is rejected', async () => {
  const token = await sessionMod.createSessionToken(42, 'patient', 3600);
  const [, sig] = token.split('.');
  const forgedPayload = Buffer.from(
    JSON.stringify({ uid: 1, role: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString('base64url');
  const forgedToken = `${forgedPayload}.${sig}`;
  assert.equal(await sessionMod.verifySessionToken(forgedToken), null);
});

test('OWASP A07: tampered signature or malformed token is rejected', async () => {
  const token = await sessionMod.createSessionToken(10, 'doctor', 3600);
  const [payloadB64, sig] = token.split('.');
  const badSig = `${sig.slice(0, -2)}AA`;
  assert.equal(await sessionMod.verifySessionToken(`${payloadB64}.${badSig}`), null);
  assert.equal(await sessionMod.verifySessionToken('not-a-valid-token'), null);
  assert.equal(await sessionMod.verifySessionToken(''), null);
  assert.equal(await sessionMod.verifySessionToken(null), null);
});

test('OWASP A07: expired session token is rejected', async () => {
  const token = await sessionMod.createSessionToken(10, 'doctor', 60);
  const futureEpoch = Math.floor(Date.now() / 1000) + 120;
  assert.equal(await sessionMod.verifySessionToken(token, futureEpoch), null);
});

test('OWASP A07: unsupported role (e.g. COORDINATOR) is rejected when issuing session token', async () => {
  await assert.rejects(() => sessionMod.createSessionToken(10, 'COORDINATOR', 3600), /Invalid role/);
});

// ----------------------------------------------------------------------------
// 2. KIỂM THỬ PHÂN QUYỀN RBAC TẬP TRUNG THEO ROUTE (OWASP A01)
// ----------------------------------------------------------------------------
test('OWASP A01: public routes are allowed without session', () => {
  assert.deepEqual(rbacMod.evaluateRouteAccess('/landing', null), { action: 'allow' });
  assert.deepEqual(rbacMod.evaluateRouteAccess('/login', null), { action: 'allow' });
});

test('OWASP A01: unauthenticated users are redirected to login on all protected areas', () => {
  for (const route of ['/patient/records', '/doctor/records/create', '/receptionist/check-in', '/admin/users']) {
    const decision = rbacMod.evaluateRouteAccess(route, null);
    assert.equal(decision.action, 'redirect');
    assert.equal(decision.reason, 'UNAUTHENTICATED');
    assert.equal(decision.destination, `/login?redirect=${encodeURIComponent(route)}`);
  }
});

test('OWASP A01: cross-role access (Privilege Escalation) is blocked and redirected to own dashboard', () => {
  const patientSession = { uid: 5, role: 'patient', exp: 9999999999 };
  const doctorSession = { uid: 9, role: 'doctor', exp: 9999999999 };
  const receptionistSession = { uid: 12, role: 'receptionist', exp: 9999999999 };

  assert.deepEqual(rbacMod.evaluateRouteAccess('/admin/users', patientSession), {
    action: 'redirect',
    destination: '/patient/dashboard',
    reason: 'FORBIDDEN_ROLE',
  });
  assert.deepEqual(rbacMod.evaluateRouteAccess('/doctor/records/create', patientSession), {
    action: 'redirect',
    destination: '/patient/dashboard',
    reason: 'FORBIDDEN_ROLE',
  });
  assert.deepEqual(rbacMod.evaluateRouteAccess('/admin/settings', doctorSession), {
    action: 'redirect',
    destination: '/doctor/dashboard',
    reason: 'FORBIDDEN_ROLE',
  });
  assert.deepEqual(rbacMod.evaluateRouteAccess('/doctor/dashboard', receptionistSession), {
    action: 'redirect',
    destination: '/receptionist/dashboard',
    reason: 'FORBIDDEN_ROLE',
  });
});

test('OWASP A01: authorized roles can access their designated workspaces', () => {
  assert.deepEqual(
    rbacMod.evaluateRouteAccess('/patient/records', { uid: 5, role: 'patient', exp: 9999999999 }),
    { action: 'allow' }
  );
  assert.deepEqual(
    rbacMod.evaluateRouteAccess('/doctor/records/create', { uid: 9, role: 'doctor', exp: 9999999999 }),
    { action: 'allow' }
  );
  assert.deepEqual(
    rbacMod.evaluateRouteAccess('/receptionist/check-in', { uid: 12, role: 'receptionist', exp: 9999999999 }),
    { action: 'allow' }
  );
  assert.deepEqual(
    rbacMod.evaluateRouteAccess('/admin/users', { uid: 1, role: 'admin', exp: 9999999999 }),
    { action: 'allow' }
  );
});

// ----------------------------------------------------------------------------
// 3. KIỂM THỬ CHẶN CHIẾM ĐOẠT TÀI KHOẢN & NÂNG QUYỀN KHI ĐĂNG KÝ (OWASP A07/A01)
// ----------------------------------------------------------------------------
test('OWASP A07: registerUser rejects existing email instead of overwriting password', async () => {
  let updateCalled = false;
  const authMod = loadModule('app/(auth)/actions/auth.ts', {
    '@/lib/prisma': {
      __esModule: true,
      default: {
        user: {
          findUnique: async () => ({ id: 1, email: 'victim@medicare.vn', role: 'PATIENT' }),
          update: async () => {
            updateCalled = true;
            return {};
          },
          create: async () => ({}),
        },
      },
    },
    '@/lib/session': sessionMod,
    'next/headers': { cookies: async () => ({ set() {}, delete() {}, get() {} }) },
  });

  const res = await authMod.registerUser('Attacker', 'victim@medicare.vn', 'newpass123', 'PATIENT');
  assert.equal(res.success, false);
  assert.equal(updateCalled, false);
});

test('OWASP A01: public registerUser forces PATIENT role even if ADMIN, DOCTOR, or RECEPTIONIST is requested', async () => {
  const createdRoles = [];
  const authMod = loadModule('app/(auth)/actions/auth.ts', {
    '@/lib/prisma': {
      __esModule: true,
      default: {
        user: {
          findUnique: async () => null,
          create: async ({ data }) => {
            createdRoles.push(data.role);
            return { id: createdRoles.length, ...data };
          },
        },
      },
    },
    '@/lib/session': sessionMod,
    'next/headers': { cookies: async () => ({ set() {}, delete() {}, get() {} }) },
  });

  for (const requestedRole of ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT']) {
    const res = await authMod.registerUser('Test User', `${requestedRole.toLowerCase()}@medicare.vn`, 'secret123', requestedRole);
    assert.equal(res.success, true);
  }
  assert.deepEqual(createdRoles, ['PATIENT', 'PATIENT', 'PATIENT', 'PATIENT']);
});

test('OWASP A05/A07: demoLogin is blocked in production unless ENABLE_DEMO_LOGIN=true', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevEnable = process.env.ENABLE_DEMO_LOGIN;
  process.env.NODE_ENV = 'production';
  delete process.env.ENABLE_DEMO_LOGIN;

  try {
    const authMod = loadModule('app/(auth)/actions/auth.ts', {
      '@/lib/prisma': { __esModule: true, default: { user: {} } },
      '@/lib/session': sessionMod,
      'next/headers': { cookies: async () => ({ set() {}, delete() {}, get() {} }) },
    });

    const res = await authMod.demoLogin('ADMIN');
    assert.equal(res.success, false);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevEnable === undefined) delete process.env.ENABLE_DEMO_LOGIN;
    else process.env.ENABLE_DEMO_LOGIN = prevEnable;
  }
});

test('OWASP A07: demoLogin in demo mode issues valid HMAC-signed medicare_session for all 4 roles', async () => {
  const prevEnable = process.env.ENABLE_DEMO_LOGIN;
  process.env.ENABLE_DEMO_LOGIN = 'true';

  try {
    const roleUsers = {
      PATIENT: { id: 101, fullName: 'Bệnh nhân Demo', email: 'bn@medicare.vn', role: 'PATIENT', status: 'Hoạt động' },
      DOCTOR: { id: 102, fullName: 'Bác sĩ Demo', email: 'bs@medicare.vn', role: 'DOCTOR', status: 'Hoạt động' },
      RECEPTIONIST: { id: 103, fullName: 'Lễ tân Demo', email: 'lt@medicare.vn', role: 'RECEPTIONIST', status: 'Hoạt động' },
      ADMIN: { id: 104, fullName: 'Admin Demo', email: 'ad@medicare.vn', role: 'ADMIN', status: 'Hoạt động' },
    };

    for (const role of ['PATIENT', 'DOCTOR', 'RECEPTIONIST', 'ADMIN']) {
      const storedCookies = new Map();
      const authMod = loadModule('app/(auth)/actions/auth.ts', {
        '@/lib/prisma': {
          __esModule: true,
          default: {
            user: {
              findFirst: async ({ where }) => roleUsers[where.role] ?? null,
              findUnique: async () => null,
            },
          },
        },
        '@/lib/session': sessionMod,
        'next/headers': {
          cookies: async () => ({
            set: (name, value, opts) => storedCookies.set(name, { value, opts }),
            delete: () => {},
            get: () => undefined,
          }),
        },
      });

      const res = await authMod.demoLogin(role);
      assert.equal(res.success, true);
      assert.equal(res.role, role.toLowerCase());

      const sessionCookie = storedCookies.get(sessionMod.SESSION_COOKIE_NAME);
      assert.ok(sessionCookie);
      assert.equal(sessionCookie.opts.httpOnly, true);
      const verified = await sessionMod.verifySessionToken(sessionCookie.value);
      assert.equal(verified?.uid, roleUsers[role].id);
      assert.equal(verified?.role, role.toLowerCase());
    }
  } finally {
    if (prevEnable === undefined) delete process.env.ENABLE_DEMO_LOGIN;
    else process.env.ENABLE_DEMO_LOGIN = prevEnable;
  }
});

test('OWASP A07: loginUser sets valid HMAC-signed medicare_session cookie and blocks inactive account', async () => {
  const passwordHash = await bcrypt.hash('pass1234', 4);
  const storedCookies = new Map();

  const makeAuth = (userRecord) =>
    loadModule('app/(auth)/actions/auth.ts', {
      '@/lib/prisma': {
        __esModule: true,
        default: { user: { findUnique: async () => userRecord } },
      },
      '@/lib/session': sessionMod,
      'next/headers': {
        cookies: async () => ({
          set: (name, value, opts) => storedCookies.set(name, { value, opts }),
          delete: () => {},
          get: () => undefined,
        }),
      },
    });

  // Tài khoản bị khóa -> bị từ chối
  const lockedAuth = makeAuth({ id: 7, email: 'locked@medicare.vn', passwordHash, role: 'PATIENT', status: 'Tạm khóa', fullName: 'Locked' });
  const lockedRes = await lockedAuth.loginUser('locked@medicare.vn', 'pass1234', 'PATIENT');
  assert.equal(lockedRes.success, false);

  // Tài khoản hợp lệ -> cấp cookie medicare_session đã ký
  const activeAuth = makeAuth({ id: 7, email: 'ok@medicare.vn', passwordHash, role: 'PATIENT', status: 'Hoạt động', fullName: 'Active' });
  const activeRes = await activeAuth.loginUser('ok@medicare.vn', 'pass1234', 'PATIENT');
  assert.equal(activeRes.success, true);

  const sessionCookie = storedCookies.get(sessionMod.SESSION_COOKIE_NAME);
  assert.ok(sessionCookie);
  assert.equal(sessionCookie.opts.httpOnly, true);
  assert.equal(sessionCookie.opts.sameSite, 'lax');
  const verified = await sessionMod.verifySessionToken(sessionCookie.value);
  assert.equal(verified?.uid, 7);
  assert.equal(verified?.role, 'patient');
});

// ----------------------------------------------------------------------------
// 4. KIỂM THỬ CÔ LẬP API KEY CỦA CHATBOT (OWASP A02/A05)
// ----------------------------------------------------------------------------
test('OWASP A02: chatbot ignores client-supplied apiKey and falls back safely when server key is unset', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const chatRoute = loadModule('app/api/ai/chat/route.ts', {
      'next/server': {
        NextResponse: {
          json: (body, init) => ({ body, status: init?.status ?? 200 }),
        },
      },
    });
    const fakeReq = {
      json: async () => ({
        messages: [{ role: 'user', content: 'Tôi bị đau đầu và chóng mặt' }],
        apiKey: 'AIza-fake-client-supplied-key',
      }),
    };
    const response = await chatRoute.POST(fakeReq);
    assert.equal(response.status, 200);
    assert.equal(response.body.isLiveAI, false);
    assert.equal(response.body.source, 'medicare-expert-nlp');
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});
