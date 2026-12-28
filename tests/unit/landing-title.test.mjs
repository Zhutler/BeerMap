import test from 'node:test';
import assert from 'node:assert/strict';
import { renderLanding } from '../../build/landing.mjs';

// Google унёс «Де купити» из начала заголовка в конец и показал остаток с маленькой буквы:
// заголовок начинаем с сути, а название сайта говорим отдельно.
test('лендинг: заголовок не начинается с названия сайта, название задано для Google', () => {
  const html = renderLanding('pivo');
  const title = html.match(/<title>([^<]*)<\/title>/)[1];
  assert.match(title, /^Карта .* – dekupyty$/);
  assert.match(html, /<html itemscope itemtype="https:\/\/schema\.org\/WebSite"/); // разметкой, а не скриптом: лендинг без <script>
  assert.match(html, /<meta itemprop="name" content="dekupyty">/);
  assert.match(html, /property="og:site_name" content="dekupyty"/);
});
