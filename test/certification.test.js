'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const pkg = require('../package.json');
const lock = require('../npm-shrinkwrap.json');
const schema = require('../config.schema.json');
test('certification metadata, transport and installation rules', () => {
  assert.match(pkg.name, /^homebridge-/);
  for (const key of ['homebridge-plugin', 'supports-hap']) assert.ok(pkg.keywords.includes(key));
  assert.ok(pkg.keywords.length > 2);
  assert.match(pkg.homepage, /^https:\/\//);
  assert.match(pkg.bugs.url, /^https:\/\//);
  assert.equal(pkg.license, 'MIT');
  assert.ok(fs.existsSync(require('node:path').join(__dirname, '../LICENSE')));
  for (const hook of ['preinstall','install','postinstall']) assert.equal(pkg.scripts[hook], undefined);
  for (const dep of [pkg.dependencies, pkg.optionalDependencies]) {
    assert.equal(dep?.homebridge, undefined);
    assert.equal(dep?.['hap-nodejs'], undefined);
    for (const spec of Object.values(dep || {})) assert.match(spec, /^\d+\.\d+\.\d+$/);
  }
  assert.equal(lock.version, pkg.version);
  for (const [name, item] of Object.entries(lock.packages)) {
    if (!name) continue;
    assert.match(item.resolved, /^https:\/\/registry\.npmjs\.org\//);
    assert.match(item.integrity, /^sha(512|1)-/);
  }
});
test('platform initializer and configuration schema agree', () => {
  let alias;
  require('../index')({ registerPlatform(plugin, platform, ctor) {
    assert.equal(plugin, pkg.name); assert.equal(typeof ctor, 'function'); alias = platform;
  } });
  assert.equal(schema.pluginAlias, alias);
  assert.equal(schema.pluginType, 'platform');
  assert.equal(schema.schema.properties.name.type, 'string');
  function check(node) {
    if (!node || typeof node !== 'object') return;
    if (Object.hasOwn(node, 'required')) assert.ok(Array.isArray(node.required));
    Object.values(node).forEach(check);
  }
  check(schema.schema);
});
