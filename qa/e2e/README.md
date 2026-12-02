# Stage 4

На зафиксированном checkout f685f85. Для воспроизведения API-проверки выполните следующую команду из корня проекта в авторизованной локальной оболочке. Задайте свободные уникальные имя контейнера и имя тестовой базы в команде. Доступ к локальному Engine за пределами sandbox уже проверен. Не направляйте команды на другие Docker contexts.

```powershell
$root = (Get-Location).Path
node --input-type=module -e "import {assertTargetPolicy} from './qa/environment-guard.mjs'; assertTargetPolicy({environment:'local',suite:'functional',workers:1,requests:5})"
if ($LASTEXITCODE) { exit $LASTEXITCODE }
docker --context desktop-linux compose -f compose.yaml run --no-deps --name qa-stage04-api-repeat -v "$root/backend/voice:/app/voice:ro" -v "$root/backend/config:/app/config:ro" -v "$root/frontend/app/shift/data:/frontend/app/shift/data:ro" -v "$root/qa/e2e:/stage4:ro" -e OPENAI_API_KEY= -e OPENAI_MODEL= -e GROQ_API_KEY= -e FISH_AUDIO_API_KEY= backend python -B -c "import sys,django; from django.conf import settings; from django.core.management import call_command; sys.path.insert(0,'/stage4'); settings.DATABASES['default']['TEST']={'NAME':'qa_stage04_repeat'}; settings.CHANNEL_LAYERS={'default':{'BACKEND':'channels.layers.InMemoryChannelLayer'}}; django.setup(); call_command('test','test_final_fragment',parallel=1,interactive=False,verbosity=2)"
```

Контрольный фрагмент на 10 минут. 401 выгоден и исчезает в +22 с, 402 низкой стоимости, 403 с подачей 12 км, 404 приходит уведомлением в +10 с. Зоны в заказах фиксированы, настройка ограничения зоны требует отдельного сценария. Метки внутренние. Отдельная операция POST загружает три файла. Затем Django client получает предложение и три снимка. Тест использует контролируемые часы.

Для оставшегося сквозного прогона нужен один изолированный UI/API стенд на согласованном SHA. После проверки health загрузить три CSV в браузере, пройти одну смену и экспортировать CSV приложением. В `scenarios.json` сохранены семь точных фраз Golden и три сценария для пробелов корпуса. Это план команд, записанный до запуска новой фикстуры. Проверяйте ключи заказов в выбранной смене и состояние до и после каждой реплики. Передайте только точные совпадения Golden с фактическими доказательствами в AI runner. Для оценщика приложите manifest, экспорт и сопроводительные источники из методики Stage 3.
