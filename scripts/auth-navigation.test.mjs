import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const requireDependency = createRequire(import.meta.url);
const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadModule(relativePath, dependencies = {}) {
  const filename = path.join(projectDirectory, relativePath);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const compiledModule = { exports: {} };
  const execute = vm.runInThisContext(`(function(require, module, exports) { ${source}\n})`, { filename });
  execute(name => Object.hasOwn(dependencies, name) ? dependencies[name] : requireDependency(name), compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const navigation = loadModule('lib/auth-navigation.ts');

function findForm(element) {
  if (!element || typeof element !== 'object') return null;
  if (element.type === 'form') return element;
  const children = element.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findForm(child);
    if (found) return found;
  }
  return null;
}

async function submitLogin(query, result) {
  const destinations = [];
  const react = requireDependency('react');
  const login = loadModule('app/(auth)/login/page.tsx', {
    react: { ...react, useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}] },
    'next/navigation': {
      useRouter: () => ({ replace: destination => destinations.push(destination), push: destination => destinations.push(destination) }),
      useSearchParams: () => new URLSearchParams(query),
    },
    '@/app/(auth)/actions/auth': { loginUser: async () => result },
    '@/lib/auth-navigation': navigation,
  });
  const loginFormElement = login.default().props.children;
  const form = findForm(loginFormElement.type(loginFormElement.props));
  assert.ok(form, 'The actual login form must be rendered.');
  await form.props.onSubmit({ preventDefault() {} });
  return destinations;
}

for (const redirect of ['', '/landing', '/patient/appointments', 'https://other.example', '//other.example', 'javascript:alert(1)']) {
  test(`ordinary password login opens the landing page for patient with redirect ${redirect || '(none)'}`, async () => {
    const query = new URLSearchParams(redirect ? { redirect } : {}).toString();
    assert.deepEqual(await submitLogin(query, { success: true, role: 'patient' }), ['/landing']);
  });
}

test('password login with dashboard redirect opens the patient dashboard', async () => {
  const query = new URLSearchParams({ redirect: '/patient/dashboard' }).toString();
  assert.deepEqual(await submitLogin(query, { success: true, role: 'patient' }), ['/patient/dashboard']);
});

test('password login from landing booking returns to /landing/dat-lich', async () => {
  const query = new URLSearchParams({ redirect: '/landing/dat-lich' }).toString();
  assert.deepEqual(await submitLogin(query, { success: true, role: 'patient' }), ['/landing/dat-lich']);
});

for (const role of ['doctor', 'admin', 'receptionist']) {
  test(`password login still opens the ${role} dashboard`, async () => {
    assert.deepEqual(await submitLogin('redirect=/landing', { success: true, role }), [`/${role}/dashboard`]);
  });
}

test('failed password authentication does not open a dashboard', async () => {
  assert.deepEqual(await submitLogin('redirect=/landing', { success: false, message: 'Invalid credentials' }), []);
});

async function googleCallback(role, query) {
  const previousFetch = globalThis.fetch;
  const environmentNames = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'NEXT_PUBLIC_APP_URL'];
  const previousEnvironment = Object.fromEntries(environmentNames.map(name => [name, process.env[name]]));
  const cookieWrites = [];
  process.env.GOOGLE_CLIENT_ID = 'test-client';
  process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
  process.env.NEXT_PUBLIC_APP_URL = 'https://clinic.example.test';
  globalThis.fetch = async input => {
    if (input === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-token' });
    if (input === 'https://www.googleapis.com/oauth2/v3/userinfo') return Response.json({ email: 'patient@example.test', name: 'Test user' });
    throw new Error('Unexpected external request in authentication test.');
  };
  try {
    const callback = loadModule('app/api/auth/google/callback/route.ts', {
      'next/server': { NextResponse: { redirect: destination => Response.redirect(destination, 307) } },
      'next/headers': { cookies: async () => ({ set: (...args) => cookieWrites.push(args) }) },
      '@/lib/prisma': { user: { findUnique: async () => ({ id: 123, role, fullName: 'Test user', avatar: 'test-avatar' }) } },
      '@/lib/auth-navigation': navigation,
      '@/lib/session': loadModule('lib/session.ts'),
    });
    const response = await callback.GET({
      nextUrl: new URL(`https://clinic.example.test/api/auth/google/callback?${query}`),
      headers: new Headers({ host: 'clinic.example.test' }),
    });
    return { response, cookieWrites };
  } finally {
    globalThis.fetch = previousFetch;
    for (const name of environmentNames) {
      if (previousEnvironment[name] === undefined) delete process.env[name];
      else process.env[name] = previousEnvironment[name];
    }
  }
}

for (const role of ['PATIENT', 'DOCTOR', 'ADMIN', 'RECEPTIONIST']) {
  test(`Google callback opens the correct destination for ${role.toLowerCase()}`, async () => {
    const { response, cookieWrites } = await googleCallback(role, 'code=test-code&state=%2Flanding');
    const destination = role === 'PATIENT' ? '/landing' : `/${role.toLowerCase()}/dashboard`;
    assert.equal(response.headers.get('location'), `https://clinic.example.test${destination}`);
    assert.equal(cookieWrites.find(([name]) => name === 'user_role')[1], role.toLowerCase());
    assert.equal(cookieWrites.find(([name]) => name === 'user_id')[1], '123');
  });
}

test('Google callback from a booking link returns to /landing/dat-lich', async () => {
  const { response } = await googleCallback('PATIENT', 'code=test-code&state=%2Flanding%2Fdat-lich');
  assert.equal(response.headers.get('location'), 'https://clinic.example.test/landing/dat-lich');
});

test('Google callback preserves the dashboard destination after a booking login', async () => {
  const { response } = await googleCallback('PATIENT', 'code=test-code&state=%2Fpatient%2Fdashboard');
  assert.equal(response.headers.get('location'), 'https://clinic.example.test/patient/dashboard');
});

test('Google callback ignores external redirect destinations', async () => {
  const { response } = await googleCallback('PATIENT', 'code=test-code&state=https%3A%2F%2Fother.example');
  assert.equal(response.headers.get('location'), 'https://clinic.example.test/landing');
});

test('cancelled Google authentication returns to login without creating a session', async () => {
  const { response, cookieWrites } = await googleCallback('PATIENT', 'error=access_denied&state=%2Flanding');
  assert.equal(response.headers.get('location'), 'https://clinic.example.test/login?error=GoogleAuthFailed');
  assert.equal(cookieWrites.length, 0);
});

function findElements(element, predicate) {
  if (!element || typeof element !== 'object') return [];
  const children = element.props?.children;
  return [
    ...(predicate(element) ? [element] : []),
    ...(Array.isArray(children) ? children : [children]).flatMap(child => findElements(child, predicate)),
  ];
}

for (const role of ['PATIENT', 'patient', 'DOCTOR', 'ADMIN', 'RECEPTIONIST']) {
  test(`landing navbar shows the ${role} account in both desktop and mobile navigation`, () => {
    const react = requireDependency('react');
    let stateIndex = 0;
    const navbar = loadModule('app/landing/components/LandingNavbar.tsx', {
      react: {
        ...react,
        useEffect: () => {},
        useState: initial => [stateIndex++ === 2 ? true : initial, () => {}],
      },
      'next/navigation': { usePathname: () => '/landing' },
      '@/components/LogoutButton': { default: () => null },
      '@/lib/auth-navigation': navigation,
    });
    const user = { id: 123, fullName: 'Nguyễn Văn An', role };
    const tree = navbar.default({ initialUser: user });
    const accountPath = `/${role.toLowerCase()}/dashboard`;
    const accountLinks = findElements(tree, element => element.props?.href === accountPath);
    assert.equal(accountLinks.length, 2);
    const bookingLinks = findElements(tree, element => element.props?.href === '/landing/dat-lich');
    assert.equal(bookingLinks.length, 2);
    if (role.toUpperCase() === 'PATIENT') {
      assert.equal(findElements(tree, element => element.props?.children === 'Bệnh nhân').length, 2);
    }
    assert.equal(findElements(tree, element => element.props?.href === '/login').length, 0);
    assert.ok(findElements(tree, element => element.props?.children === user.fullName).length > 0);
  });
}

async function openAccountEntry(userId, user) {
  const requests = [];
  const account = loadModule('app/landing/tai-khoan/page.tsx', {
    'next/headers': { cookies: async () => ({ get: () => userId === undefined ? undefined : { value: userId } }) },
    'next/navigation': { redirect: destination => { throw new Error(`redirect:${destination}`); } },
    '@/lib/prisma': { user: { findUnique: async () => { requests.push('user'); return user; } } },
    '@/lib/auth-navigation': navigation,
  });
  return { render: () => account.default(), requests };
}

for (const id of [undefined, '', 'invalid', '0', '-1', '1.5']) {
  test(`landing account entry requires login for an invalid session ID (${id ?? 'missing'})`, async () => {
    const { render, requests } = await openAccountEntry(id, null);
    await assert.rejects(render, /redirect:\/login\?redirect=%2Fpatient%2Fdashboard/);
    assert.equal(requests.length, 0);
  });
}

test('landing account entry sends a missing or inactive account to login', async () => {
  for (const user of [null, { role: 'PATIENT', status: 'Khóa' }]) {
    const { render, requests } = await openAccountEntry('123', user);
    await assert.rejects(render, /redirect:\/login\?redirect=%2Fpatient%2Fdashboard/);
    assert.deepEqual(requests, ['user']);
  }
});

test('landing account entry opens the patient dashboard', async () => {
  const { render, requests } = await openAccountEntry('123', { role: 'PATIENT', status: 'Hoạt động' });
  await assert.rejects(render, /redirect:\/patient\/dashboard/);
  assert.deepEqual(requests, ['user']);
});

test('staff opening the landing account link go to their own workspace', async () => {
  for (const role of ['DOCTOR', 'ADMIN', 'RECEPTIONIST']) {
    const { render, requests } = await openAccountEntry('123', { role, status: 'Hoạt động' });
    await assert.rejects(render, new RegExp(`redirect:/${role.toLowerCase()}/dashboard`));
    assert.deepEqual(requests, ['user']);
  }
});

test('landing booking page renders standalone BookingClient without redirecting guests to login', async () => {
  const BookingClientStub = () => null;
  const bookingPage = loadModule('app/landing/dat-lich/page.tsx', {
    'next/headers': { cookies: async () => ({ get: () => undefined }) },
    '@/lib/session': loadModule('lib/session.ts'),
    '@/lib/prisma': {
      facility: { findMany: async () => [] },
      specialty: { findMany: async () => [] },
      doctorProfile: { findMany: async () => [] },
    },
    './BookingClient': { __esModule: true, default: BookingClientStub },
    '../components/LandingNavbar': { __esModule: true, default: () => null },
  });
  const tree = await bookingPage.default();
  const bookingClients = findElements(tree, element => element.type === BookingClientStub);
  assert.equal(bookingClients.length, 1);
  assert.equal(bookingClients[0].props.isLoggedIn, false);
});

function elementText(element) {
  if (typeof element === 'string') return element;
  const children = element?.props?.children;
  return (Array.isArray(children) ? children : [children]).map(child => {
    if (!child) return '';
    return typeof child === 'string' ? child : elementText(child);
  }).join('');
}

for (const signedIn of [true, false]) {
  test(`landing homepage booking buttons always open /landing/dat-lich (signedIn=${signedIn})`, async () => {
    const section = loadModule('app/landing/components/LandingBookingSection.tsx');
    const home = loadModule('app/landing/page.tsx', {
      'next/headers': { cookies: async () => ({ get: () => signedIn ? { value: '123' } : undefined }) },
      '@/lib/prisma': {
        user: { findUnique: async () => ({ id: 123, fullName: 'Nguyễn Văn An', role: 'PATIENT' }) },
        facility: { findMany: async () => [] },
        doctorProfile: { findMany: async () => [] },
      },
      './components/LandingBookingSection': section,
      './components/LandingNavbar': { default: () => null },
    });
    const tree = await home.default();
    const sectionElement = findElements(tree, element => element.type === section.default)[0];
    const sectionTree = section.default(sectionElement.props);
    assert.equal(findElements(sectionTree, element => element.props?.href === '/landing/dat-lich').length, 1);
    assert.equal(findElements(sectionTree, element => element.type === 'form').length, 0);
  });
}
