import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUpRight, AudioLines, BookOpen, BrainCircuit, ChartNoAxesColumn,
  CheckCheck, ChevronDown, Code2, Database, FileAudio, ListFilter, Mic, Route, SlidersHorizontal,
  Volume2, Waves, Wrench, type LucideIcon } from "lucide-react";
import styles from "./architecture.module.css";
import { toolGroups } from "./tool-groups";

export const metadata = { title: "Архитектура · Drive Assistant" };

// Pin line links to the published revision in which these symbols were verified.
const repository = "https://github.com/NocarDvanSiegfried/dreivee_cool_apps/blob/272bb35a76a2d5a3fb476a375f16dd2a8fa9dd99/";
const ragRepository = "https://github.com/NocarDvanSiegfried/dreivee_cool_apps/blob/e4a77f17f73a88d59fc0be0c996e3623471ef712/";

const eventSearch = [
  { title: "Когда включается поиск", text: "После проверок обычной афиши и истории водителя Django проверяет флаг DRIVEE_RAG_ENABLED. Для поиска нужен вопрос со знаком «?» и словом о событиях, например «Что будет в театре?». По умолчанию флаг выключен.",
    links: [["Порядок обработки", "backend/voice/demo_api.py#L143-L170"], ["Флаг и слова для поиска", "backend/voice/rag/service.py#L22-L59"]] },
  { title: "Откуда берутся события", text: "Афишу Саха театра и программу фестиваля «Зима начинается с Якутии» от ЯСИА заранее импортируют в PostgreSQL. Во время разговора помощник ищет среди активных записей в этой базе.",
    links: [["Импорт источников", "backend/voice/management/commands/sync_rag_events.py#L12-L40"], ["Отбор записей", "backend/voice/rag/repository.py#L17-L42"]] },
  { title: "Как выбираются совпадения", text: "Из базы отбирается до 200 событий. Redis хранит результаты повторных запросов. При промахе кэша OpenAI переводит вопрос в числовой вектор, а поиск по косинусному сходству возвращает до пяти совпадений.",
    links: [["Кэш и поиск", "backend/voice/rag/service.py#L103-L134"], ["Сравнение векторов", "backend/voice/rag/core.py#L96-L119"]] },
  { title: "Что получает водитель", text: "Из первых трёх совпадений Django собирает ответ с названиями и площадками. Для вопроса «Какие события сегодня?» в CSV-смене берётся день воспроизведения. Если поиск недоступен или пуст, помощник сверяется с сохранённой программой ЯСИА за этот день. Если и там пусто, показывает подписанный пример с демокарты.",
    links: [["Сборка ответа из фактов", "backend/voice/rag/service.py#L143-L149"], ["Программа ЯСИА", "backend/voice/rag/fixtures/winter_yakutia_2026_verified.json#L1-L18"], ["События демокарты", "frontend/app/shift/data/events.json#L4-L15"]] },
];

function Block({ icon: Icon, title, tech, text, file, line, children }: {
  icon: LucideIcon; title: string; tech: string; text: string; file: string; line: number;
  children?: ReactNode;
}) {
  return <details className={styles.block}>
    <summary><Icon size={19} aria-hidden="true" /><span><strong>{title}</strong><small>{tech}</small></span>
      <ChevronDown className={styles.chevron} size={15} aria-hidden="true" /></summary>
    <div className={styles.explanation}><p>{text}</p>{children}
      <a href={repository + file + "#L" + line} target="_blank" rel="noopener noreferrer"><Code2 size={14} aria-hidden="true" />
        {file.split("/").pop()}<ArrowUpRight size={13} aria-hidden="true" /></a>
    </div>
  </details>;
}

function Connector() {
  return <div className={styles.connector} aria-hidden="true"><ArrowDown size={17} /></div>;
}

export default function ArchitecturePage() {
  return <main className={styles.page}>
    <div className={styles.wrap}>
      <Link href="/" className={styles.back}><ArrowLeft size={16} /> К демо</Link>
      <header className={styles.header}>
        <div><h1>Архитектура помощника</h1>
          <p>Как голосовая команда водителя превращается в действие и ответ. Раскройте блок, чтобы посмотреть алгоритм и код.</p></div>
        <a className={styles.docs} href={repository + "docs/architecture.md"} target="_blank" rel="noopener noreferrer"><BookOpen size={16} /> Архитектура в Markdown <ArrowUpRight size={14} /></a>
      </header>
      <section className={styles.diagram} aria-label="Путь голосовой команды">
        <div className={styles.grid}>
          <Block icon={Mic} title="Раннее распознавание" tech="MediaRecorder · Web Audio · VAD"
            text="Браузер проверяет микрофон каждые 20 мс и в короткую паузу отправляет накопленную запись WebM в Groq. Если водитель продолжил говорить, следующая попытка включает всю фразу. Для просмотра и команды «Заверши разговор» достаточно 700 мс тишины. Ставка и завершение поездки ждут 1000 мс от последнего слова."
            file="frontend/app/early-transcription.ts" line={1} />
          <Block icon={Waves} title="Прогрев соединений" tech="HTTPX · Keep-Alive"
            text="При включении микрофона браузер запускает прогрев в фоне. Пока водитель говорит, Django параллельно обращается к Groq, OpenAI и Fish Audio. У каждого сервиса свой пул HTTP-соединений. Повторный запрос может использовать уже открытое соединение и сэкономить время на TCP и TLS."
            file="backend/voice/views.py" line={43} />
        </div>
        <Connector />
        <div className={styles.single}>
          <Block icon={Waves} title="Распознавание речи" tech="Groq · Whisper Large V3 Turbo"
            text="Django передаёт запись в Groq с указанием русского языка. Текст возвращается в голосовую сессию. Повторные обращения используют пул HTTP-соединений."
            file="backend/voice/transcription.py" line={58} />
        </div>
        <Connector />
        <section className={styles.engine} aria-labelledby="engine-title">
          <div className={styles.engineTitle}><span className={styles.engineIcon}><Route size={22} /></span>
            <div><h2 id="engine-title">Обработка команды</h2><p>Django · Python · Drivee Agent Harness</p></div></div>
          <div className={styles.grid}>
            <Block icon={ListFilter} title="Типовая команда" tech="Локальный разбор"
              text="Django нормализует текст и сопоставляет его с этапом поездки. Например, для «Предложи 500, нет, 550» парсер извлекает исправленную сумму 550 ₽ и передаёт её обработчику ставки."
              file="backend/voice/demo_intent.py" line={85} />
            <Block icon={BrainCircuit} title="Сложный запрос" tech="OpenAI · Responses API"
              text="Когда нужен ответ модели, Django выбирает один из трёх профилей. Для знакомого общего вопроса отправляет только текст, для ставки по выбранному заказу — краткий контекст и четыре инструмента заказов. В остальных случаях доступен полный набор. Чем меньше схем и истории в запросе, тем меньше входных данных нужно обработать."
              file="backend/voice/prompt_profiles.py" line={43} />
          </div>
          <section id="rag" aria-labelledby="rag-title" className={styles.rag}>
            <h3 id="rag-title">RAG · поиск по городской афише</h3>
            <div className={styles.grid}>
              {eventSearch.map(step => <details key={step.title} className={styles.block}>
                <summary><strong>{step.title}</strong><ChevronDown className={styles.chevron} size={15} aria-hidden="true" /></summary>
                <div className={styles.explanation}><p>{step.text}</p>
                  <ul>{step.links.map(([label, path]) => <li key={path}>
                    <a href={ragRepository + path} target="_blank" rel="noopener noreferrer">
                      <Code2 size={14} aria-hidden="true" />{label}<ArrowUpRight size={13} aria-hidden="true" /></a>
                  </li>)}</ul>
                </div>
              </details>)}
            </div>
          </section>
          <section id="shift-archive" aria-labelledby="shift-archive-title" className={styles.rag}>
            <h3 id="shift-archive-title">Архив смен · 1–21 декабря 2025</h3>
            <div className={styles.grid}>
              <details className={styles.block}>
                <summary><strong>Что хранится в архиве</strong><ChevronDown className={styles.chevron} size={15} aria-hidden="true" /></summary>
                <div className={styles.explanation}><p>7 исходных CSV за три недели. В исторических таблицах 1 532 344 заказа и 35 705 смен. В сменах и снимках ленты встречаются 1 410 уникальных водителей.</p>
                  <p>Шесть таблиц хранятся в PostgreSQL. Самая большая часть архива — 15 794 372 снимка ленты — разбита на 21 суточный Parquet-файл.</p>
                  <a href={ragRepository + "docs/drivee-data-layer.md#L7-L21"} target="_blank" rel="noopener noreferrer">Состав набора данных <ArrowUpRight size={13} /></a>
                </div>
              </details>
              <details className={styles.block}>
                <summary><strong>Как открывается одна смена</strong><ChevronDown className={styles.chevron} size={15} aria-hidden="true" /></summary>
                <div className={styles.explanation}><p>PostgreSQL находит смену по первичному ключу. Для воспроизведения первых десяти минут SQLite указывает группы строк с этой сменой. PyArrow отбирает группы по времени и читает нужные столбцы порциями. Цены и маршруты загружаются только для заказов фрагмента.</p>
                  <p>Бэкенд кэширует до двух архивных фрагментов на процесс. В браузер приходит текущая лента.</p>
                  <p>Контрольный замер для смены №3: 127 снимков за десять минут. При первом открытии пик памяти отдельного процесса Django вырос с 75,3 до 160,7 МиБ, включая загрузку PyArrow.</p>
                  <ul><li><Link href="/replay/">Найти смену по номеру</Link></li>
                    <li><a href={ragRepository + "data/feed_snapshots_reader.py#L257-L269"} target="_blank" rel="noopener noreferrer">Поиск групп строк в SQLite <ArrowUpRight size={13} /></a></li></ul>
                </div>
              </details>
            </div>
          </section>
          <div className={styles.modules}>
            <Block icon={Database} title="Контекст смены" tech="Лента · смарт-уведомления"
              text="На главной используются демозаказы Анны и Ивана. В выбранной CSV-смене сервер сверяет время воспроизведения со снимками ленты и временем уведомлений. Карточки и помощник используют одни и те же доступные заявки."
              file="backend/voice/replay.py" line={61} />
            <Block icon={SlidersHorizontal} title="Подбор заказа" tech="Фильтры · рубли в час"
              text="Сначала отбираются заявки по району, направлению, цене и времени подачи. Из подходящих помощник выбирает лучшую по сумме ставки за час, включая время до пассажира."
              file="backend/voice/demo_ride.py" line={30} />
            <Block icon={Wrench} title="Инструменты водителя" tech="26 инструментов · 6 групп"
              text="Раскройте группу и выберите инструмент, чтобы увидеть его обработчик в GitHub. Схемы группы показывают, какие параметры модель передаёт Django."
              file="backend/voice/driver_tools.py" line={16}>
              <ul className={styles.tools}>
                {toolGroups.map(group => <li key={group.schema}><details>
                  <summary>{group.name} · {group.tools.length}<ChevronDown size={14} aria-hidden="true" /></summary>
                  <ul>{group.tools.map(([name, label, handler]) => <li key={name}>
                    <a href={repository + handler} target="_blank" rel="noopener noreferrer">
                      <span>{label}<code>{name}</code></span><ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                  </li>)}</ul>
                  <a href={repository + "backend/voice/driver_tools.py#" + group.schema} target="_blank" rel="noopener noreferrer">
                    Схемы группы «{group.name}»<ArrowUpRight size={13} aria-hidden="true" /></a>
                </details></li>)}
              </ul>
            </Block>
            <Block icon={Route} title="Как устроен ReAct" tech="Drivee Agent Harness · function calling"
              text="В демо модель отвечает водителю или предлагает одно действие, которое проверяет Django. Обработчик также поддерживает цикл ReAct для уточнения контекста. Он может вернуть модели результат чтения и дать ей до двух таких наблюдений. В текущих профилях демо список инструментов наблюдения пуст."
              file="backend/voice/harness.py" line={45} />
            <Block icon={Database} title="Состояние поездки" tech="PostgreSQL · Django ORM"
              text="Сервер хранит этап поездки, выбранный заказ, цену и версию состояния по идентификатору сессии. После перезагрузки браузер восстанавливает поездку."
              file="backend/voice/models.py" line={4} />
            <Block icon={CheckCheck} title="Защита от повторной ставки" tech="Транзакция · request_id"
              text="Перед изменением заказа Django блокирует строку сессии и проверяет версию. При повторе запроса с тем же идентификатором сервер может вернуть сохранённый результат ставки."
              file="backend/voice/demo_api.py" line={201} />
            <Block icon={ChartNoAxesColumn} title="Логи ответов" tech="Тайминги браузера · CSV"
              text="Браузер связывает фразу, ответ, заказ и ставку. Для голоса фиксируются конец речи и начало воспроизведения. На странице логов можно скачать CSV текущего демо."
              file="frontend/app/demo-log.ts" line={56} />
          </div>
        </section>
        <Connector />
        <div className={styles.grid} aria-label="Два варианта озвучки">
          <Block icon={FileAudio} title="Готовая реплика" tech="Локальный MP3"
            text="После выполнения команды сервер ищет полное совпадение реплики в каталоге. Для знакомого ответа браузер получает ссылку на готовый MP3."
            file="backend/voice/prepared_speech.py" line={23} />
          <Block icon={AudioLines} title="Озвучка по частям" tech="OpenAI → SSE → Fish Audio"
            text="Django читает поток текста OpenAI и отправляет первую законченную фразу в браузер событием speech. Браузер сразу запрашивает её озвучку. Когда приходит окончательный ответ, продолжение можно синтезировать во время воспроизведения первой фразы."
            file="backend/voice/demo_intent.py" line={184} />
        </div>
        <Connector />
        <div className={styles.single}><Block icon={Volume2} title="Голосовой ответ" tech="Браузер · HTMLAudioElement"
          text="Плеер воспроизводит готовый файл или поток синтеза. Для потока используется MediaSource, если браузер поддерживает MP3. Начало проигрывания передаётся в журнал задержек."
          file="frontend/app/play-speech.ts" line={50} /></div>
      </section>
    </div>
  </main>;
}
