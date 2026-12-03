// Старые адреса zhutler.github.io: переадресация на dekupyty.com с сохранением ?city= / ?place= / ?edit= и #.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redirectHtml } from '../../build/deploy-ghpages.mjs';

test('переадресация сохраняет параметры ссылки (QR ?city=, ?edit=, ?place=)', () => {
  const html = redirectHtml('https://dekupyty.com/nizashcho-myla/');
  const script = html.match(/<script>([^<]*)<\/script>/)[1];
  for (const search of ['', '?city=%D0%9B%D1%8C%D0%B2%D1%96%D0%B2', '?edit=abc', '?place=budupivo-bolharska-87a']) {
    let went = null;
    new Function('location', script)({ search, hash: '#x', replace: u => { went = u; } });
    assert.equal(went, `https://dekupyty.com/nizashcho-myla/${search}#x`);
  }
  assert.match(html, /http-equiv="refresh" content="0;url=https:\/\/dekupyty\.com\/nizashcho-myla\/"/); // без JS
  assert.match(html, /rel="canonical" href="https:\/\/dekupyty\.com\/nizashcho-myla\/"/);
});
