import { useState, useMemo } from "react";
import { Link } from "react-router-dom";

// ── Data ──────────────────────────────────────────────────────────────────────

type HelpItem = {
  to: string;
  icon: string;
  label: string;
  short: string;
  description: string;
  tips?: string[];
};

type HelpGroup = {
  id: string;
  icon: string;
  label: string;
  items: HelpItem[];
};

const HELP_GROUPS: HelpGroup[] = [
  {
    id: "dashboard",
    icon: "🏠",
    label: "Дашборд",
    items: [
      {
        to: "/",
        icon: "🏠",
        label: "Дашборд",
        short: "Головна сторінка з загальним оглядом",
        description:
          "Зведений огляд всієї інфраструктури: загальна кількість ВМ, покриття моніторингом Zabbix, активні проблеми, останні зміни в CMDB, стан кластерів та використання ресурсів. Відображає дані станом на останню синхронізацію.",
        tips: [
          "Якщо показник «Дані станом на» старший за 24 год — натисніть «Оновити дані».",
          "Кліки по карткам ведуть до відповідного детального розділу.",
        ],
      },
    ],
  },
  {
    id: "cmdb",
    icon: "🗃️",
    label: "CMDB & Інвентар",
    items: [
      {
        to: "/comparison",
        icon: "🔍",
        label: "CMDB vs Zabbix",
        short: "Перевірка покриття CMDB-інвентарю моніторингом",
        description:
          "Порівнює список ВМ і фізичних серверів з Jira Insight CMDB з хостами Zabbix. Показує які CI охоплені моніторингом, а які — ні. Дозволяє швидко виявити пропуски в моніторингу або застарілі записи CMDB.",
        tips: [
          "Колонка «Zabbix Host» — назва хоста у Zabbix з яким зіставлено запис.",
          "Статус «Не моніториться» означає що для цього CI не знайдено відповідного хоста у Zabbix.",
          "Натисніть на назву CI щоб відкрити запис в Jira Insight.",
        ],
      },
      {
        to: "/cmdb-vcenter",
        icon: "🔎",
        label: "CMDB vs vCenter",
        short: "Розбіжності між CMDB і реальними параметрами з vCenter",
        description:
          "Порівнює атрибути ВМ і фізичних серверів між Jira Insight і vCenter/vSphere. Виявляє розбіжності в кількості vCPU, обсязі RAM, назві кластера, IP-адресі та FQDN. Дозволяє синхронізувати CMDB з фактичними параметрами.",
        tips: [
          "Розділ «Diff» показує відмінності — зеленим виділено значення з vCenter (актуальне), червоним — застаріле значення CMDB.",
          "Кнопка «Sync → CMDB» оновлює атрибути безпосередньо в Jira Insight.",
          "Розбіжність кластера може означати що ВМ була змігрована без оновлення CMDB.",
        ],
      },
      {
        to: "/vcenter-new-vms",
        icon: "🆕",
        label: "Нові ВМ з vCenter",
        short: "ВМ в vCenter без запису в CMDB",
        description:
          "Список ВМ які є в vCenter але відсутні в Jira Insight CMDB. Допомагає вчасно реєструвати нові ВМ в інвентарі. Відображає: назву, кластер, кількість vCPU/RAM, стан живлення, дату створення.",
        tips: [
          "Відсортуйте за датою створення щоб побачити найновіші ВМ першими.",
          "ВМ з шаблонів (Template) відфільтровані — показуються лише реальні ВМ.",
        ],
      },
      {
        to: "/cmdb-stats",
        icon: "📋",
        label: "Зміни CMDB",
        short: "Журнал щоденних змін в інвентарі",
        description:
          "Показує щоденну динаміку змін кількості CI в CMDB по типах (ВМ, сервери, застосунки, мережа тощо): скільки об'єктів додано, оновлено або видалено. Дозволяє відстежити темп росту інвентарю та аномальні зміни.",
        tips: [
          "Велика кількість «оновлено» в один день може означати масове виправлення атрибутів.",
          "Натисніть на дату для деталей по конкретному типу CI.",
        ],
      },
      {
        to: "/cmdb-completeness",
        icon: "✅",
        label: "Completeness",
        short: "Якість заповнення атрибутів CI",
        description:
          "Оцінює наповненість записів CMDB: які обов'язкові атрибути порожні (IP, кластер, статус, OS тощо). Показує відсоток заповненості по кожному типу CI та виводить конкретні записи з пропусками.",
        tips: [
          "Метрика Completeness Score = відсоток заповнених ключових атрибутів.",
          "Клікніть на рядок щоб відкрити запис в Jira та заповнити атрибути.",
        ],
      },
      {
        to: "/applications",
        icon: "🧩",
        label: "Застосунки & ІТ-сервіси",
        short: "Реєстр застосунків, сервісів, БД та СГД",
        description:
          "Перелік застосунків, ІТ-сервісів, БД-інстансів та систем зберігання даних з Jira Insight. Відображає зв'язки між сервісами та ВМ на яких вони працюють, статус та відповідальний підрозділ.",
      },
      {
        to: "/network-inventory",
        icon: "🌐",
        label: "Мережевий інвентар",
        short: "Мережеве обладнання з CMDB",
        description:
          "Інвентар мережевого обладнання з Jira Insight: роутери, комутатори, файрволи, точки доступу Wi-Fi. Показує локацію, статус та параметри пристроїв.",
      },
      {
        to: "/server-rooms",
        icon: "🏢",
        label: "Серверні кімнати",
        short: "Серверні кімнати та їх прив'язка до майданчиків",
        description:
          "Список серверних кімнат та майданчиків (Sites) з Jira Insight. Відображає ієрархію: майданчик → серверна кімната → обладнання, статус та відповідальний підрозділ.",
      },
      {
        to: "/infra-growth",
        icon: "📈",
        label: "Зростання інфра.",
        short: "Динаміка зростання кількості CI по місяцях",
        description:
          "Графік накопиченої кількості CI (ВМ, сервери, сервіси) по місяцях. Дозволяє оцінити темп росту інфраструктури та спланувати ресурси на майбутнє.",
      },
      {
        to: "/jira-ci-links",
        icon: "🔗",
        label: "CI в задачах Jira",
        short: "Зв'язки між Jira-задачами і CI",
        description:
          "Показує які CI з CMDB прив'язані до Jira-задач (завдань, інцидентів, змін). Допомагає знайти активні задачі по конкретному серверу або ВМ.",
      },
    ],
  },
  {
    id: "resources",
    icon: "💻",
    label: "Ресурси",
    items: [
      {
        to: "/resources",
        icon: "💻",
        label: "Ресурси ВМ",
        short: "CPU і RAM утилізація всіх ВМ",
        description:
          "Таблиця ВМ з показниками CPU та RAM: середнє і максимальне використання за обраний період (7, 14, 30 або 90 днів) на основі даних Zabbix. Також показує дані vCenter: CPU Ready %, Balloon та Swap пам'ять.",
        tips: [
          "Оберіть потрібний період аналізу у верхньому правому куті.",
          "Червоний рядок — утилізація вище порогу (критичне навантаження).",
          "Сірий рядок — ВМ не моніторується в Zabbix (немає даних).",
          "Клікніть на назву ВМ щоб відкрити деталі з графіком використання ресурсів.",
        ],
      },
      {
        to: "/physical-servers",
        icon: "🗄️",
        label: "Фіз. сервери",
        short: "CPU і RAM утилізація фізичних серверів",
        description:
          "Аналогічно «Ресурсам ВМ» — але для фізичних серверів з CMDB. Показує використання CPU та RAM за обраний період на основі даних Zabbix.",
      },
      {
        to: "/clusters",
        icon: "🖥️",
        label: "Кластери",
        short: "Ресурси vSphere-кластерів та over-commit",
        description:
          "Агрегована статистика по кластерах vSphere: загальна кількість vCPU та RAM, коефіцієнт vCPU over-commit відносно фізичних ядер, середнє та пікове навантаження ВМ кластера. Допомагає оцінити запас потужності кластера.",
        tips: [
          "Over-commit ratio > 4:1 для CPU — потенційний ризик деградації продуктивності.",
          "Колонка «ВМ» — кількість активних ВМ у кластері за даними CMDB.",
        ],
      },
      {
        to: "/rightsizing",
        icon: "⚖️",
        label: "Rightsizing",
        short: "Рекомендації з оптимізації розміру ВМ",
        description:
          "Виявляє переnadані (oversized) та недонадані (undersized) ВМ на основі фактичного використання CPU і RAM. Рекомендує зменшити vCPU/RAM для ВМ з постійно низькою утилізацією або збільшити для перевантажених.",
        tips: [
          "Oversized: середній CPU < 20% і RAM < 40% — ресурси можна скоротити.",
          "Undersized: середній CPU > 80% або RAM > 85% — ВМ потребує більше ресурсів.",
          "Прогнозована економія ліцензій Windows Server розраховується автоматично.",
        ],
      },
      {
        to: "/disk-analytics",
        icon: "💽",
        label: "Диски / Аналітика",
        short: "Поточна утилізація дискового простору",
        description:
          "Показує заповненість дисків ВМ: відсоток, використано/всього ГБ за даними Zabbix. Виділяє диски з критичним заповненням (> 85%) та ті що швидко заповнюються.",
        tips: [
          "Якщо у ВМ кілька дисків — відображається найгірший показник.",
          "Натисніть на рядок щоб побачити всі диски конкретної ВМ.",
        ],
      },
      {
        to: "/disk-forecast",
        icon: "📈",
        label: "Диски / Прогноз",
        short: "Прогноз заповнення дисків",
        description:
          "Прогнозує дату коли диск ВМ досягне порогу заповненості (90%) на основі лінійного тренду зростання за останні 30 днів. Допомагає вчасно розширити диски.",
        tips: [
          "Прогноз коректний лише для дисків з рівномірним ростом.",
          "«Немає тренду» — диск зростає дуже повільно або нерівномірно.",
        ],
      },
      {
        to: "/capacity",
        icon: "📐",
        label: "Capacity Plan",
        short: "Планування ресурсів кластерів",
        description:
          "Оцінює скільки нових ВМ стандартного розміру ще можна розмістити в кожному кластері без перевищення порогів over-commit CPU та RAM. Корисно для планування закупівлі серверів.",
        tips: [
          "Розрахунок базується на поточному середньому розмірі ВМ кластера.",
          "Враховує конфігуровані пороги over-commit з налаштувань.",
        ],
      },
      {
        to: "/vm-snapshots",
        icon: "📸",
        label: "VM Snapshots",
        short: "Знімки ВМ з vCenter",
        description:
          "Список всіх знімків (snapshots) ВМ з vCenter: назва знімка, дата створення, вік у днях, кластер. Старі знімки займають місце на datastore і можуть сповільнювати ВМ.",
        tips: [
          "Знімки старші 30 днів підсвічуються — рекомендується видалити.",
          "Кнопка «Оновити» робить живий запит до vCenter (займає ~10 сек).",
        ],
      },
      {
        to: "/datastores",
        icon: "💾",
        label: "Datastores",
        short: "Стан датасторів vCenter",
        description:
          "Перелік всіх датасторів vCenter з їх ємністю, вільним місцем та відсотком заповнення. Показує до якого кластера прив'язаний кожен datastore.",
        tips: [
          "Datastores > 85% заповнення підсвічуються як критичні.",
        ],
      },
      {
        to: "/vm-age",
        icon: "🕰️",
        label: "Вік VM",
        short: "Розподіл ВМ за датою створення",
        description:
          "Гістограма та таблиця ВМ з датою створення. Дозволяє побачити «вікову структуру» парку ВМ — скільки ВМ створено 1, 2, 5+ років тому. Корисно для планування модернізації.",
      },
      {
        to: "/host-distribution",
        icon: "🖧",
        label: "Розподіл по хостах",
        short: "Кількість ВМ на кожному ESXi-хості",
        description:
          "Показує скільки ВМ запущено на кожному ESXi-хості. Дозволяє виявити нерівномірне розподілення навантаження та хости з надмірною кількістю ВМ.",
      },
      {
        to: "/power-state",
        icon: "⚡",
        label: "Power State",
        short: "Стан живлення ВМ",
        description:
          "Розподіл ВМ за станом живлення: увімкнені (poweredOn), вимкнені (poweredOff), призупинені (suspended). Показує список вимкнених ВМ для перевірки чи вони потрібні.",
        tips: [
          "Вимкнена ВМ продовжує займати місце на datastore.",
          "ВМ вимкнені > 90 днів — кандидати на виведення з експлуатації.",
        ],
      },
    ],
  },
  {
    id: "monitoring",
    icon: "🔔",
    label: "Моніторинг",
    items: [
      {
        to: "/problems",
        icon: "⚠️",
        label: "Проблеми ВМ",
        short: "Активні проблеми Zabbix для ВМ з CMDB",
        description:
          "Список активних тригерів Zabbix лише для ВМ з Jira Insight CMDB. Відображає severity (Warning/Average/High/Disaster), час виникнення, тривалість та повідомлення. Дозволяє швидко оцінити стан парку ВМ.",
        tips: [
          "Фільтр по severity дозволяє зосередитись на критичних проблемах.",
          "Натисніть на назву хоста щоб перейти в Zabbix для деталей.",
        ],
      },
      {
        to: "/zabbix-problems",
        icon: "🚨",
        label: "Zabbix Проблеми",
        short: "Всі активні проблеми моніторингу",
        description:
          "Всі активні проблеми Zabbix (не лише ВМ з CMDB): сервери, мережеве обладнання, послуги тощо. Показує severity, тривалість, підтвердження (acknowledge). Аналог Zabbix-дашборду Problems.",
      },
      {
        to: "/zabbix-trends",
        icon: "📊",
        label: "Zabbix Тренди",
        short: "Графіки метрик за обраний хост",
        description:
          "Інтерактивні графіки трендів метрик Zabbix: CPU, RAM, диск, мережа. Оберіть хост і метрику щоб побачити динаміку за останні 7, 14 або 30 днів.",
        tips: [
          "Дані беруться з локальної бази (metric_hourly) — не з Zabbix напряму.",
          "Доступні лише метрики які були зібрані під час синхронізацій.",
        ],
      },
      {
        to: "/network",
        icon: "🌐",
        label: "Мережа / Проблеми",
        short: "Активні проблеми мережевого обладнання",
        description:
          "Активні тригери Zabbix для мережевого обладнання (роутери, комутатори, файрволи, AP). Відображає тільки пристрої з CMDB, що відповідають мережевим типам CI.",
      },
      {
        to: "/vcenter",
        icon: "🏥",
        label: "vCenter Health",
        short: "CPU Ready, Balloon/Swap, стан ВМ з vCenter",
        description:
          "Метрики продуктивності ВМ з vCenter за обраний період: CPU Ready % (затримка планувальника), CPU Co-Stop %, Memory Balloon/Swap KB. Виявляє ВМ з проблемами продуктивності на рівні гіпервізора.",
        tips: [
          "CPU Ready > 5% — ВМ чекає на фізичний CPU, хост перевантажений.",
          "Memory Balloon > 0 — гіпервізор забирає RAM у ВМ для інших, потрібно більше RAM на хості.",
          "Вкладка «Гіпервізори» показує агрегований CPU Ready по ESXi-хостах.",
          "Вкладка «Знімки» — поточний список snapshots з vCenter.",
        ],
      },
      {
        to: "/uptime",
        icon: "⏱️",
        label: "Аптайм ВМ",
        short: "Час безперервної роботи ВМ",
        description:
          "Показує uptime ВМ з даних Zabbix: скільки часу ВМ безперервно працює. Виявляє ВМ які нещодавно перезавантажувались або мають нестабільну роботу.",
      },
      {
        to: "/monitoring-coverage",
        icon: "📡",
        label: "Покриття монітор.",
        short: "Динаміка охоплення CMDB моніторингом",
        description:
          "Графік покриття CMDB-інвентарю моніторингом Zabbix по датах: відсоток ВМ і фізичних серверів які мають відповідний хост у Zabbix. Дозволяє відстежити як покриття змінювалось з часом.",
      },
      {
        to: "/backup-coverage",
        icon: "💿",
        label: "Backup Coverage",
        short: "Покриття ВМ резервним копіюванням",
        description:
          "Показує які ВМ мають резервне копіювання за даними Zabbix (наявність відповідного тригера або item). Виявляє ВМ без backup-захисту.",
      },
    ],
  },
  {
    id: "security",
    icon: "🛡️",
    label: "Безпека",
    items: [
      {
        to: "/security",
        icon: "🛡️",
        label: "Безпека",
        short: "Зведений дашборд безпеки",
        description:
          "Загальний огляд стану безпеки інфраструктури: кількість ВМ з застарілими ОС (end-of-life), знайдені CVE-вразливості, зомбі-сервери без активності. Агрегує дані з інших розділів безпеки.",
      },
      {
        to: "/os-report",
        icon: "🖥",
        label: "Операційні ОС",
        short: "Розподіл ОС за версіями та EOL-статус",
        description:
          "Перелік операційних систем на ВМ: Windows Server, Linux-дистрибутиви, їх версії та дата закінчення підтримки (End of Life). Виділяє ОС які вже не отримують оновлення безпеки.",
        tips: [
          "ОС з позначкою EOL — критичний ризик безпеки, рекомендується оновлення.",
          "Відсортуйте за датою EOL щоб побачити найбільш термінові оновлення.",
        ],
      },
      {
        to: "/zombie-servers",
        icon: "💀",
        label: "Зомбі-сервери",
        short: "ВМ без активності в Zabbix",
        description:
          "Список ВМ які тривалий час не виявляли активності в Zabbix: немає тригерів, немає даних метрик, або host disabled. Потенційно це покинуті ВМ які можна вивести з експлуатації.",
        tips: [
          "Оцінка зомбі-ризику (score) базується на кількох факторах: відсутність даних, статус у CMDB, давність останньої активності.",
          "Score ≥ 5 — висока ймовірність що ВМ непотрібна.",
        ],
      },
      {
        to: "/license-report",
        icon: "🪪",
        label: "Ліцензії WS",
        short: "Підрахунок ліцензій Windows Server",
        description:
          "Розраховує кількість ліцензій Windows Server по версіях (2016/2019/2022) та кластерах з урахуванням правил ліцензування Microsoft (пакети по 2 ядра, мінімум 8 ядер на ВМ). Показує вартість ліцензій.",
        tips: [
          "Розрахунок Datacenter vs Standard враховується автоматично за типом кластера.",
          "Дані по кількості ядер беруться з CMDB (vCPU) або vCenter.",
        ],
      },
      {
        to: "/vuln-scanner",
        icon: "🔐",
        label: "CVE Scanner",
        short: "Перевірка ВМ на відомі CVE-вразливості",
        description:
          "Зіставляє версії ОС ВМ з базою NVD (National Vulnerability Database) і показує відомі CVE-вразливості. Дозволяє пріоритизувати ВМ для патчингу за severity (Critical/High/Medium).",
        tips: [
          "База NVD оновлюється під час синхронізації даних.",
          "Оберіть фільтр severity щоб зосередитись на критичних CVE.",
        ],
      },
    ],
  },
  {
    id: "lifecycle",
    icon: "🔄",
    label: "Зміни & Lifecycle",
    items: [
      {
        to: "/vm-changes",
        icon: "🔄",
        label: "Зміни VM",
        short: "Журнал змін конфігурації ВМ",
        description:
          "Відстежує зміни конфігурації ВМ між синхронізаціями: зміни кількості vCPU, обсягу RAM, кластера та статусу. Дозволяє побачити хто і коли змінював параметри ВМ.",
        tips: [
          "Зміни записуються автоматично при кожній синхронізації даних.",
          "Фільтр по типу зміни (CPU/RAM/Cluster) звужує результати.",
        ],
      },
      {
        to: "/vm-migrations",
        icon: "🔀",
        label: "Міграції VM",
        short: "Переміщення ВМ між хостами та кластерами",
        description:
          "Показує факти vMotion-міграцій ВМ між ESXi-хостами або кластерами на основі змін поля runtime_host в vCenter. Дозволяє відстежити де ВМ знаходилась раніше.",
      },
      {
        to: "/decommission",
        icon: "🗑️",
        label: "Виведення ВМ",
        short: "Кандидати на виведення з експлуатації",
        description:
          "Перелік ВМ які є кандидатами на виведення: вимкнені тривалий час, немає активності в Zabbix, або власник не визначений. Розраховується оцінка «ризику виведення» (decommission score).",
        tips: [
          "Перед виведенням переконайтесь що ВМ не обслуговує сервіс — перевірте розділ «Застосунки».",
          "Score > 7 — ВМ з великою ймовірністю непотрібна.",
        ],
      },
      {
        to: "/decommissioned",
        icon: "📴",
        label: "Виведені з екс.",
        short: "Архів виведених CI",
        description:
          "Архівний список ВМ та серверів зі статусом «Виведено з експлуатації» в CMDB. Дозволяє перевірити коли CI було виведено та ким.",
      },
    ],
  },
  {
    id: "topology",
    icon: "🗺️",
    label: "Топологія",
    items: [
      {
        to: "/topology",
        icon: "🗺️",
        label: "Топологія",
        short: "Граф зв'язків між CI",
        description:
          "Інтерактивна граф-карта зв'язків між CI: ВМ, кластери, застосунки, ІТ-сервіси. Дозволяє наочно побачити залежності між компонентами інфраструктури. Вузли можна переміщати, масштабувати і фільтрувати.",
        tips: [
          "Оберіть вузол щоб побачити всі його зв'язки.",
          "Перетягніть вузли для кращого розташування графа.",
          "Фільтр по типу CI звужує відображення.",
        ],
      },
    ],
  },
];

// ── Component ─────────────────────────────────────────────────────────────────

function HighlightText({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-yellow-200 dark:bg-yellow-700 rounded px-0.5">{text.slice(idx, idx + query.length)}</mark>
      {text.slice(idx + query.length)}
    </>
  );
}

export default function HelpPage() {
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return HELP_GROUPS;
    return HELP_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.short.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q)
      ),
    })).filter((g) => g.items.length > 0);
  }, [search]);

  const toggleGroup = (id: string) =>
    setExpanded((p) => ({ ...p, [id]: !p[id] }));

  const isOpen = (id: string) =>
    search.trim() !== "" || expanded[id] !== false;

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">
          📖 Довідка
        </h1>
        <p className="text-gray-500 dark:text-slate-400">
          Опис кожного розділу сайту — що показує, як користуватись та корисні поради.
        </p>
      </div>

      {/* Search */}
      <div className="relative mb-8">
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-lg select-none">🔍</span>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Пошук по розділах..."
          className="w-full pl-10 pr-4 py-3 rounded-xl border border-gray-200 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-400 text-sm shadow-sm"
        />
        {search && (
          <button
            onClick={() => setSearch("")}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-slate-200"
          >
            ✕
          </button>
        )}
      </div>

      {/* Groups */}
      {filtered.length === 0 ? (
        <div className="text-center py-16 text-gray-400 dark:text-slate-500">
          <div className="text-4xl mb-3">🔍</div>
          <p>Нічого не знайдено по запиту «{search}»</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((group) => {
            const open = isOpen(group.id);
            return (
              <div
                key={group.id}
                className="rounded-2xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden shadow-sm"
              >
                {/* Group header */}
                <button
                  onClick={() => toggleGroup(group.id)}
                  className="w-full flex items-center justify-between px-5 py-4 hover:bg-gray-50 dark:hover:bg-slate-750 transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">{group.icon}</span>
                    <span className="text-base font-semibold text-gray-800 dark:text-white">
                      {group.label}
                    </span>
                    <span className="text-xs bg-gray-100 dark:bg-slate-700 text-gray-500 dark:text-slate-400 px-2 py-0.5 rounded-full">
                      {group.items.length}
                    </span>
                  </div>
                  <span className={`text-gray-400 transition-transform duration-200 ${open ? "rotate-180" : ""}`}>
                    ▾
                  </span>
                </button>

                {/* Items */}
                {open && (
                  <div className="border-t border-gray-100 dark:border-slate-700 divide-y divide-gray-100 dark:divide-slate-700">
                    {group.items.map((item) => (
                      <HelpCard key={item.to} item={item} query={search} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function HelpCard({ item, query }: { item: HelpItem; query: string }) {
  const [open, setOpen] = useState(!!query);

  // Expand on search
  useMemo(() => {
    if (query) setOpen(true);
  }, [query]);

  return (
    <div className="px-5 py-4">
      <div
        className="flex items-start gap-3 cursor-pointer group"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="text-xl mt-0.5 select-none">{item.icon}</span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium text-gray-800 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
              <HighlightText text={item.label} query={query} />
            </span>
            <Link
              to={item.to}
              onClick={(e) => e.stopPropagation()}
              className="text-xs text-blue-500 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 opacity-0 group-hover:opacity-100 transition-opacity"
            >
              Відкрити →
            </Link>
          </div>
          <p className="text-sm text-gray-500 dark:text-slate-400 mt-0.5">
            <HighlightText text={item.short} query={query} />
          </p>
        </div>
        <span className={`text-gray-300 dark:text-slate-600 mt-1 flex-shrink-0 transition-transform duration-150 ${open ? "rotate-180" : ""}`}>
          ▾
        </span>
      </div>

      {open && (
        <div className="mt-3 ml-9 space-y-3">
          <p className="text-sm text-gray-600 dark:text-slate-300 leading-relaxed">
            <HighlightText text={item.description} query={query} />
          </p>
          {item.tips && item.tips.length > 0 && (
            <ul className="space-y-1.5">
              {item.tips.map((tip, i) => (
                <li key={i} className="flex gap-2 text-sm text-gray-500 dark:text-slate-400">
                  <span className="text-blue-400 flex-shrink-0 mt-0.5">💡</span>
                  <HighlightText text={tip} query={query} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
