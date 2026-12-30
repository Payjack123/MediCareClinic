import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const requireDependency = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadModule(relativePath, dependencies = {}) {
  const filename = path.join(root, relativePath);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  const compiledModule = { exports: {} };
  const execute = vm.runInThisContext(
    `(function(require, module, exports) { ${source}\n})`,
    { filename }
  );
  execute(
    (name) => (Object.hasOwn(dependencies, name) ? dependencies[name] : requireDependency(name)),
    compiledModule,
    compiledModule.exports
  );
  return compiledModule.exports;
}

const adminAvatarMod = loadModule('components/AdminAvatar.tsx');
const AdminAvatar = adminAvatarMod.default;
const { getAdminInitials } = adminAvatarMod;

const adminAccountMod = loadModule('components/AdminAccount.tsx', {
  './AdminAvatar': adminAvatarMod,
  './NotificationBell': {
    __esModule: true,
    default: () => React.createElement('button', { 'data-testid': 'notification-bell' }, 'Bell'),
  },
  'next/link': {
    __esModule: true,
    default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children),
  },
});
const AdminAccount = adminAccountMod.default;

test('getAdminInitials handles Vietnamese names, demo suffixes, and single-word fallbacks cleanly', () => {
  assert.equal(getAdminInitials(null), 'AD');
  assert.equal(getAdminInitials(''), 'AD');
  assert.equal(getAdminInitials('Admin'), 'AD');
  assert.equal(getAdminInitials('Super Admin'), 'SA');
  assert.equal(getAdminInitials('Nguyễn Minh Anh'), 'NA');
  assert.equal(getAdminInitials('Quản trị viên Hệ thống (Demo)'), 'QT');
  assert.equal(getAdminInitials('Admin 1'), 'A1');
});

test('AdminAvatar renders MediCare blue #2563EB fallback badge matching other roles', () => {
  const html = renderToStaticMarkup(React.createElement(AdminAvatar, { fullName: 'Admin' }));
  assert.match(html, /bg-\[#2563EB\]/);
  assert.match(html, /border-2 border-white/);
  assert.match(html, /ring-1 ring-blue-100/);
  assert.match(html, />AD<\/span>/);
});

test('AdminAvatar ignores ui-avatars.com and renders custom image URLs when provided', () => {
  const uiAvatarHtml = renderToStaticMarkup(
    React.createElement(AdminAvatar, {
      fullName: 'Nguyễn Minh Anh',
      avatar: 'https://ui-avatars.com/api/?name=Admin',
    })
  );
  assert.doesNotMatch(uiAvatarHtml, /<img/);
  assert.match(uiAvatarHtml, />NA<\/span>/);

  const customHtml = renderToStaticMarkup(
    React.createElement(AdminAvatar, {
      fullName: 'Nguyễn Minh Anh',
      avatar: '/images/admin-avatar.png',
    })
  );
  assert.match(customHtml, /<img[^>]+src="\/images\/admin-avatar\.png"/);
});

test('AdminAccount renders NotificationBell, settings link, role label, and AdminAvatar', () => {
  const html = renderToStaticMarkup(
    React.createElement(AdminAccount, {
      fullName: 'Quản trị viên Hệ thống (Demo)',
      avatar: null,
    })
  );
  assert.match(html, /data-testid="notification-bell"/);
  assert.match(html, /href="\/admin\/settings"/);
  assert.match(html, /Quản trị viên Hệ thống \(Demo\)/);
  assert.match(html, />Quản trị viên<\/p>/);
  assert.match(html, /bg-\[#2563EB\]/);
  assert.match(html, />QT<\/span>/);
});

test('all admin pages use AdminAccount with no leftover hardcoded black AD avatars', () => {
  const adminRoot = path.join(root, 'app', 'admin');
  const pages = [];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else if (entry.name === 'page.tsx') pages.push(fullPath);
    }
  }
  walk(adminRoot);

  assert.ok(pages.length >= 25, `Expected at least 25 admin pages, found ${pages.length}`);

  for (const pagePath of pages) {
    const content = fs.readFileSync(pagePath, 'utf8');
    const rel = path.relative(root, pagePath);
    assert.match(content, /<AdminAccount\b/, `${rel} should render <AdminAccount />`);
    assert.doesNotMatch(content, /Super Admin/, `${rel} should not hardcode Super Admin`);
    assert.doesNotMatch(
      content,
      /bg-slate-900 text-white[^"]*">\s*AD\s*</,
      `${rel} should not hardcode the old black AD avatar`
    );
  }
});
