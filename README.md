# BeerMap

Карты «Де купити» для пивоварен и медоварен. Один шаблон, много клиентов:
каждый клиент это папка в `clients/` с конфигом, картинками и ссылкой на Google-таблицу.
В браузере посетителя нет геокодинга: координаты готовятся при сборке, карта открывается сразу.

```
clients/<id>/client.json   конфиг: тексты, цвета, шрифт, маркер, страны маски, таблица, проект Cloudflare
clients/<id>/*.jpg|png     лого и иконка «Що поруч»
data/geocache.json         кеш координат (его коммитит CI)
data/cities.json           bbox городов (новые города CI добавляет сам, если город однозначный)
data/masks/*.geojson       контуры стран: Natural Earth (версия Украины, с Крымом), +3 км
template/                  разметка, стили и логика карты
build/                     сборка: таблица → координаты → dist/<id>/ → Cloudflare Pages
tests/                     unit (node:test) и e2e (Playwright), фикстуры
docs/demo/                 исходное демо «Нізащо Мила» для сравнения
```

## Как это работает

1. Раз в сутки (03:17 UTC), по кнопке или после изменений в `main` запускается
   workflow «Сборка и публикация карт».
2. Для каждого клиента скачивается CSV таблицы и проверяется: битые строки останавливают сборку с номером строки.
3. Координаты по приоритету:
   - `lat`/`lng` из таблицы (главнее всего, проверяются на попадание в город);
   - кеш `data/geocache.json` (ключ «город | улица | дом», поэтому геокодятся только новые и изменённые адреса);
   - Visicom → MapTiler → Nominatim, у каждого сначала `street`, потом `old_street`.
     Результат принимается, только если это адрес с номером дома, точка внутри bbox города
     и улица совпадает с нашей. «Центр города» и «центр улицы» отбрасываются.
4. Если адрес не найден, клиент не публикуется (на сайте остаётся прошлая версия), а в сводке
   запуска появляется таблица «проверь эти строки» со ссылками на поиск в OpenStreetMap.
   Исправь адрес или впиши координаты в `lat`/`lng`.
5. Найденные координаты коммитятся в репозиторий, страницы проверяются Playwright
   (390×844 и 1440×900, скриншоты лежат в артефактах запуска) и публикуются на Cloudflare Pages.

## Таблица

Колонки (первая строка): `name, type, city, street, house, old_street, instagram, gmaps_url, place_id, lat, lng, note, active`.

- `type`: `shop` или `bar` (можно `магазин`, `бар`, `паб`).
- `street` с типом: «вулиця Балківська», «Фонтанська дорога». `old_street`: прежнее название, если улицу переименовали.
- `house`: как на табличке: `87а`, `5-Б`, `16а/2`.
- `lat`/`lng`: необязательно, с точкой или запятой. Если заполнены, геокодер не используется.
- `gmaps_url` / `place_id`: только для кнопки «Прокласти маршрут». Координаты из Google на карту не берём.
- `active`: `FALSE` / `ні` / `0` скрывает точку, пусто = показывать.

Доступ: «Настройки доступа» → «Все, у кого есть ссылка» → «Читатель». В `sheetCsvUrl` тогда ставится
`https://docs.google.com/spreadsheets/d/<ID таблицы>/export?format=csv` (первый лист; для другого добавь `&gid=<номер листа из адресной строки>`).
Другой вариант: Файл → Поделиться → Опубликовать в интернете → лист → CSV, и вставить полученную ссылку.

## Новый клиент

1. `npm run new-client -- <id> "<Название>" [--shape cap|hex|drop] [--text LD]`
   создаёт `clients/<id>/client.json` и временное лого из инициалов. Клиент создаётся **черновиком**
   (`"draft": true`): ежедневная сборка его пропускает.
2. Таблица: сделать копию [шаблона](https://docs.google.com/spreadsheets/d/1IliEW_BbXnSjlHprIyM8SJnWIa6FVmYhnqt6nv9ATe0/edit)
   (выпадающий список `type`, галочка `active`, вкладка «Інструкція»), доступ «Все, у кого есть ссылка: читатель»,
   ссылку `https://docs.google.com/spreadsheets/d/<ID>/export?format=csv` вставить в `sheetCsvUrl`.
3. Лого (`logo.jpg/png/svg`), цвета, `marker.text`, `marker.shape` в `client.json`; иконку «Що поруч» можно положить как `near.png`.
4. Проверить локально: `node build/build.mjs <id>` (черновик можно собрать явно).
5. Убрать `"draft": true` и закоммитить в `main`. Карта появится на `https://dekupyty.com/<id>/`.

6. Мастер печатает **личную ссылку владельца** `…/<id>/?edit=<ключ>`: отдать пивоварне. По ней на карте есть кнопка
   «+ Додати точку» (вставить ссылку из Google Maps → превью → «Додати на карту») и «Прибрати з карти» в карточке точки.
   Изменение видно всем через 2–3 минуты.
   Много точок сразу: в том же окне «Багато точок? Додати списком»: строки из Excel («Назва, місто, адреса») или ссылки
   Google Maps, до 200 штук; воркер ищет каждую в Google, владелец проверяет список (✓ / несколько вариантов / не найдено /
   уже на карте) и добавляет одним нажатием. У владельца также кнопка «Статистика» (открытия, маршруты, топ точек за 30 дней). Ключ после первого открытия запоминается в браузере и пропадает из адреса. Потерялась: `npm run edit-link -- <id>` (старая перестанет работать).
   «Карта на ваш сайт»: готовый `<iframe src="https://dekupyty.com/<id>/?embed=1">` для Tilda/Wix/WordPress; `?embed=1` убирает шапку с лого.

Шаблон кода копировать не нужно. Формы маркера: `cap` (крышка), `hex` (сота), `drop` (капля).
Новые страны для маски: `npm run masks -- POL` (код ISO3), затем закоммитить `data/masks/POL.geojson`.

## Где опубликовано

- **https://dekupyty.com/<id>/**: основной адрес (Cloudflare Pages, проект `dekupyty`, домен и DNS настраивает сборка).
  Источник: ветка `site`, каждый клиент в своей папке; клиент, у которого сборка упала, остаётся в прошлой версии.
- **https://edit.dekupyty.com**: воркер кнопки «Додати точку».
- **Старые адреса** `https://zhutler.github.io/BeerMap/<id>/` (ветка `gh-pages`) переадресуют на dekupyty.com
  с сохранением `?city=`, `?place=`, `?edit=`: старые QR-коды и ссылки работают.
- После публикации сборка сама открывает живые страницы и проверяет, что они свежие.
- Расписание продлевается после каждого ночного запуска (GitHub отключает его после 60 дней без коммитов).

## Секреты (GitHub → Settings → Secrets and variables → Actions)

| Имя | Где взять | Обязательно |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare → My Profile → API Tokens → Create Token → Custom token → Permissions: *Account · Cloudflare Pages · Edit*, *Account · Workers · Edit + Admin*, *Zone dekupyty.com · DNS · Edit* и *Workers Routes · Edit* | да |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare → Workers & Pages → справа «Account ID» | да |
| `VISICOM_API_KEY` | api.visicom.ua → регистрация → ключ Data API | желательно |
| `GOOGLE_PLACES_API_KEY` | Google Cloud → APIs → Places API (New) → ключ | для карточек и «Додати точку» |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | сервисный аккаунт `beermap-bot`, редактор таблиц клиентов | для записи в таблицу |
| `DISPATCH_TOKEN` | GitHub → Settings → Developer settings → Fine-grained tokens: репозиторий BeerMap, *Actions: Read and write* | для «Додати точку»: сборка сразу (без него точка появится после ночной сборки) |
| `MAPTILER_API_KEY` | cloud.maptiler.com → Account → API keys | по желанию |

Без ключей работает только Nominatim (бесплатный, 1 запрос в секунду).
Во вкладке **Variables** можно задать `NOMINATIM_USER_AGENT` (например, `BeerMap/0.1 (you@example.com)`),
иначе используется ссылка на репозиторий.

## Локально

```
npm ci
npm test                                   # unit
npm run build -- nizashcho-myla --offline --csv tests/fixtures/nizashcho-myla.csv \
  --cache tests/fixtures/geocache.json --cities tests/fixtures/cities.json
npx playwright test                        # e2e по dist/
npm run serve                              # http://localhost:4173/nizashcho-myla/
```

`tests/fixtures/geocache.json` содержит **примерные** координаты только для тестов, на настоящую карту они не попадают.
