import {calculate,defaultInputs} from '../src/designMath.js';
import {componentTypes} from '../server/designs.js';

// Guided in-lesson System Design builders. The topology checks are deliberately
// narrow: they verify that the learner assembled the components and links that
// the chapter is about, while the rationale and criteria stay a self-check.
const component=(key,label,type)=>({key,label,type});
const P={
 client:component('client','Клиент','Client'),
 dns:component('dns','DNS','DNS'),
 cdn:component('cdn','CDN','CDN'),
 lb:component('lb','Балансировщик нагрузки','Load Balancer'),
 gateway:component('gateway','API Gateway','API Gateway'),
 rp:component('rp','Обратный прокси','Reverse Proxy'),
 api:component('api','Go-сервис','Go Service'),
 api2:component('api2','Go-сервис · второй экземпляр','Go Service'),
 db:component('db','PostgreSQL','PostgreSQL'),
 replica:component('replica','Реплика PostgreSQL','Database Replica'),
 redis:component('redis','Redis','Redis'),
 kafka:component('kafka','Kafka','Kafka'),
 rabbit:component('rabbit','RabbitMQ','RabbitMQ'),
 storage:component('storage','Объектное хранилище','Object Storage'),
 worker:component('worker','Фоновый обработчик','Worker'),
 scheduler:component('scheduler','Планировщик','Scheduler'),
 external:component('external','Внешний сервис','External API'),
 monitoring:component('monitoring','Метрики и SLO','Monitoring'),
 logging:component('logging','Журналы','Logging'),
 tracing:component('tracing','Трассировки','Tracing'),
 search:component('search','Поисковый индекс','External API'),
 outbox:component('outbox','Transactional outbox','PostgreSQL'),
 cicd:component('cicd','CI/CD и развёртывание','Scheduler'),
 waf:component('waf','WAF и проверка входных данных','Reverse Proxy')
};
const checkTexts=texts=>texts.map((label,index)=>({id:'c'+(index+1),label}));
function task({title,scenario,components,required,edges=[],forbidden=[],forbiddenEdges=[],checks,rationalePrompt,minRationale=60,calculation=null}){
 return {
  title,scenario,rationalePrompt,minRationale,calculation,
  components:components.map(item=>typeof item==='string'?P[item]:item),
  required:[...required],edges:edges.map(edge=>[...edge]),forbidden:[...forbidden],forbiddenEdges:forbiddenEdges.map(edge=>[...edge]),
  checks:checkTexts(checks)
 };
}
const calc=(fields,expected,hint)=>({fields,expected,hint,model:{...defaultInputs}});

export const systemDesignTasks={
 'sd-requirements':task({
  title:'Первая версия сервиса заметок: границы до технологий',
  scenario:'Команда делает сервис заметок: владелец создаёт и читает свои заметки, посторонний пользователь не должен видеть чужие. Нужно честно записать первую версию и то, что в неё сознательно не входит.',
  components:['client','lb','gateway','api','db','redis','kafka','external','monitoring'],
  required:['client','gateway','api','db'],
  edges:[['client','gateway'],['gateway','api'],['api','db']],
  forbidden:['kafka','external'],
  checks:['Записаны акторы, обязательные операции и граница первой версии.','Для чтения и записи выбраны измеримые SLI и окно SLO.','Отложенные возможности явно вынесены за границы версии, а не потеряны.'],
  rationalePrompt:'Что входит в первую версию, что не входит и какой SLI вы будете измерять в первую очередь?'
 }),
 'sd-capacity':task({
  title:'Оцените нагрузку комментариев',
  scenario:'Сервис комментариев получает 8 640 000 запросов в сутки, пик выше среднего в 3 раза, чтений 80%, cache hit rate — 60%. Соберите минимальный путь и проверьте расчёт.',
  components:['client','cdn','lb','api','api2','redis','db','kafka','external'],
  required:['client','lb','api','redis','db'],
  edges:[['client','lb'],['lb','api'],['api','redis'],['api','db']],
  forbidden:['kafka','external'],
  checks:['Средний, пиковый RPS, чтения и записи посчитаны с единицами.','Записано, сколько запросов уходит в базу после кеша.','Указано, чего нельзя узнать из одних суточных чисел.'],
  rationalePrompt:'Какие допущения стоят за оценкой и где она может сильно ошибиться на коротких всплесках?',
  calculation:calc(['requests','peak','readPercent','hitPercent'],[
   {metric:'peak',min:290,max:310,label:'Пиковый RPS'},
   {metric:'db',min:140,max:175,label:'Запросы к БД в пике'}
  ],'Средний RPS — это запросы за сутки / 86 400; затем примените коэффициент пика и долю промахов кеша.')
 }),
 'sd-topology':task({
  title:'Минимальная масштабируемая топология профиля',
  scenario:'API профиля пока небольшое, но запросы растут. Начните с простого прямого пути и добавьте второй экземпляр сервиса только потому, что нужно горизонтальное масштабирование.',
  components:['client','dns','cdn','lb','api','api2','db','replica','redis','kafka'],
  required:['client','lb','api','api2','db'],
  edges:[['client','lb'],['lb','api'],['lb','api2'],['api','db'],['api2','db']],
  forbidden:['kafka'],
  checks:['Путь запроса показан от клиента до хранилища без лишних хопов.','Два экземпляра сервиса получают трафик через балансировщик, а не напрямую.','Каждая добавленная реплика или кеш имеет названную причину.'],
  rationalePrompt:'Почему выбрана именно такая топология и какой компонент станет следующей точкой отказа?'
 }),
 'sd-api':task({
  title:'Граница публичного API заказов',
  scenario:'Публичный API принимает заказы. Клиент не должен ходить напрямую в сервис и базу: на границе нужны один вход, контракт, проверка доступа и журналирование.',
  components:['client','dns','cdn','lb','gateway','api','db','monitoring','logging'],
  required:['client','gateway','api','db','logging'],
  edges:[['client','gateway'],['gateway','api'],['api','db'],['api','logging']],
  forbiddenEdges:[['client','api'],['client','db'],['gateway','db']],
  checks:['Описан контракт: ресурсы, версии, коды ошибок и лимиты.','Повторная отправка после потери ответа имеет идемпотентный контракт.','На границе видно, где проверяются доступ и размер запроса.'],
  rationalePrompt:'Какие решения зафиксированы в контракте API, а какие зависят от конкретного прокси или клиента?'
 }),
 'sd-balancing':task({
  title:'Два экземпляра API за балансировщиком',
  scenario:'Сервис API должен переживать остановку одного экземпляра. Соберите схему, в которой балансировщик выбирает только готовые экземпляры, а завершение работы не обрывает запросы молча.',
  components:['client','dns','lb','gateway','api','api2','db','redis','monitoring'],
  required:['client','lb','api','api2','db'],
  edges:[['client','lb'],['lb','api'],['lb','api2'],['api','db'],['api2','db']],
  forbidden:['gateway','redis'],
  checks:['Решение о выборе экземпляра принято в одном месте.','ReadinessProbe/filters убирают неготовый экземпляр из трафика.','Описано graceful shutdown и поведение длинных соединений.'],
  rationalePrompt:'Когда балансировщик может выбрать плохой экземпляр и что вы делаете, чтобы этого не было?'
 }),
 'sd-data-model':task({
  title:'Модель данных каталога и заказов',
  scenario:'Каталог и заказы связаны сущностями, уникальными ключами и жизненным циклом. База должна поддерживать главные запросы без преждевременной сложности.',
  components:['client','api','db','redis','storage','worker','kafka','monitoring'],
  required:['client','api','db'],
  edges:[['client','api'],['api','db']],
  forbidden:['kafka'],
  checks:['Сущности, связи и уникальные ограничения названы до выбора таблиц.','Главные шаблоны чтения и записи можно выполнить выбранной моделью.','Путь миграции и роста данных записан отдельно от первой схемы.'],
  rationalePrompt:'Какие инварианты защищает модель данных и какие запросы станут дорогими при росте?'
 }),
 'sd-consistency-models':task({
  title:'Согласованность профиля: свежие записи важнее всего',
  scenario:'Пользователь меняет профиль и сразу должен видеть своё изменение, но допустима небольшая задержка статистики. Разведите обязательные и допустимые по времени чтения.',
  components:['client','gateway','api','db','replica','redis','kafka','lb'],
  required:['client','api','db','replica'],
  edges:[['client','api'],['api','db'],['db','replica'],['api','replica']],
  forbidden:['kafka'],
  checks:['Для каждой операции записано наблюдаемое поведение, а не абстрактная «сильная согласованность».','Чтения после собственной записи маршрутизируются так, чтобы гарантия выполнялась.','Допустимая устарелость статистики ограничена по времени.'],
  rationalePrompt:'Где read-your-writes обязателен, а где eventual consistency не вредит пользователю?'
 }),
 'sd-replication':task({
  title:'Реплика для чтений и восстановления',
  scenario:'Основная база перегружена чтениями. Добавьте реплику, но не обещайте невозможного: разберите отставание, переключение и свежесть после записи.',
  components:['client','lb','api','db','replica','redis','kafka','monitoring','logging'],
  required:['client','lb','api','db','replica','monitoring'],
  edges:[['client','lb'],['lb','api'],['api','db'],['db','replica'],['api','replica'],['api','monitoring']],
  forbidden:['kafka'],
  checks:['Назначение реплики записано: чтение, резерв или и то и другое с ограничениями.','Отставание реплики измеряется, а не предполагается нулевым.','Переключение и расхождения имеют проверяемую процедуру.'],
  rationalePrompt:'Какие чтения можно отдать реплике, а какие должны идти в основную базу?'
 }),
 'sd-search':task({
  title:'Поиск по каталогу как производное представление',
  scenario:'Основной каталог живёт в PostgreSQL, а поиск должен быстро фильтровать карточки. Индекс — производная копия: постройте путь изменений и защитите доступ.',
  components:['client','gateway','api','db','search','worker','kafka','redis','monitoring'],
  required:['client','api','db','search','worker','kafka'],
  edges:[['client','api'],['api','db'],['db','kafka'],['kafka','worker'],['worker','search'],['api','search']],
  forbidden:['redis'],
  checks:['Источник истины отделён от поискового индекса и допустимой задержки.','Фильтрация доступа не полагается только на устаревший индекс без проверки.','Перестроение индекса и дубликаты событий имеют план.'],
  rationalePrompt:'Насколько может отставать поиск и что увидит пользователь с ограниченным доступом?'
 }),
 'sd-consistency':task({
  title:'Создание заказа без дублей',
  scenario:'Покупатель может потерять ответ сети и повторить создание заказа. Локальная транзакция и внешний платёж — разные границы: постройте их честно.',
  components:['client','gateway','api','db','outbox','kafka','external','worker','monitoring'],
  required:['client','gateway','api','db','outbox','external'],
  edges:[['client','gateway'],['gateway','api'],['api','db'],['db','outbox'],['outbox','kafka'],['api','external']],
  forbidden:['worker'],
  checks:['Инвариант заказа и граница локальной транзакции определены.','Ключ идемпотентности имеет область, срок и поведение при конфликте тела.','Неопределённый результат внешнего вызова не маскируется под успех или отказ.'],
  rationalePrompt:'Что произойдёт при повторе, потере ответа и одновременных запросах?'
 }),
 'sd-cache':task({
  title:'Кеш карточек товара',
  scenario:'Карточки товара читают часто, а обновляют реже. Используйте кеш только там, где промах дешевле устаревания, и посчитайте нагрузку на источник.',
  components:['client','cdn','lb','api','redis','db','kafka','monitoring'],
  required:['client','api','redis','db'],
  edges:[['client','api'],['api','redis'],['api','db']],
  forbidden:['kafka'],
  checks:['Для кеша заданы ключ, TTL и допустимая устарелость.','Промах и падение кеша не превращают базу в недоступный источник.','Гонка заполнения и инвалидирования разобрана.'],
  rationalePrompt:'Когда кеш вреднее прямого чтения и как вы это заметите?',
  calculation:calc(['requests','peak','readPercent','hitPercent'],[
   {metric:'peak',min:950,max:1050,label:'Пиковый RPS'},
   {metric:'db',min:170,max:215,label:'Запросы к БД после кеша'}
  ],'При 86 400 000 запросах в сутки средний RPS равен 1 000. В базу идут записи и промахи чтений.')
 }),
 'sd-queues':task({
  title:'Асинхронная отправка писем',
  scenario:'API принимает письма быстрее, чем провайдер успевает отправлять. Разделите приём и обработку очередью, а также посчитайте накопление во время пика.',
  components:['client','api','db','kafka','rabbit','worker','external','monitoring','logging'],
  required:['client','api','db','kafka','worker','external'],
  edges:[['client','api'],['api','db'],['api','kafka'],['kafka','worker'],['worker','external']],
  forbidden:['rabbit'],
  checks:['Получение задачи означает сохранённое состояние, а не отправку письма.','Обработчик идемпотентен при повторной доставке сообщения.','Для неуспешных сообщений есть пределы повторов и отдельная обработка ошибок.'],
  rationalePrompt:'Где теряется или дублируется работа при падении между базой, очередью и провайдером?',
  calculation:calc(['arrival','processing','duration'],[
   {metric:'queue',min:230000,max:250000,label:'Сообщений накопится за пик'}
  ],'Накопление за пик: (приход − обработка) × длительность пика.')
 }),
 'sd-resilience':task({
  title:'Устойчивый платёжный API',
  scenario:'Сбой одного экземпляра или базы не должен превращаться в каскад. Соберите схему с изоляцией, наблюдаемостью и проверяемым восстановлением.',
  components:['client','lb','api','api2','db','replica','redis','kafka','monitoring','logging','tracing','external'],
  required:['client','lb','api','db','replica','monitoring','logging'],
  edges:[['client','lb'],['lb','api'],['api','db'],['db','replica'],['api','monitoring'],['api','logging']],
  forbidden:['external','kafka'],
  checks:['Тайм-ауты и бюджет повторов ограничены по времени и числу попыток.','Отказ зависимости изолирован так, чтобы не останавливать весь путь.','Резервная копия проверена восстановлением, а не только создана.'],
  rationalePrompt:'Какой сценарий отказа вы считаете главным и как система деградирует без потери данных?'
 }),
 'sd-observability':task({
  title:'Наблюдаемость оформления заказа',
  scenario:'Нужно заранее знать, что заказ ломается, до жалоб клиентов. Соберите сигналы вокруг пользовательской операции с честным SLI.',
  components:['client','api','db','redis','external','monitoring','logging','tracing','kafka'],
  required:['client','api','db','monitoring','logging','tracing'],
  edges:[['client','api'],['api','db'],['api','monitoring'],['api','logging'],['api','tracing']],
  forbidden:['kafka'],
  checks:['SLI имеет числитель, знаменатель, окно и обработку отсутствующих данных.','Метрики, журналы и трассировки дополняют, а не дублируют друг друга.','Кардинальность меток ограничена так, чтобы не взорвать стоимость хранения.'],
  rationalePrompt:'Какой сигнал первым покажет деградацию именно оформления заказа?'
 }),
 'sd-security':task({
  title:'Границы доверия загрузки документов',
  scenario:'Пользователь загружает документы, а сервис хранит их и выдаёт владельцу. Отметьте недоверенную границу, проверку прав и безопасные журналы.',
  components:['client','waf','gateway','api','db','storage','redis','monitoring','logging'],
  required:['client','gateway','api','db','storage','logging'],
  edges:[['client','gateway'],['gateway','api'],['api','db'],['api','storage'],['api','logging']],
  forbiddenEdges:[['client','db'],['client','storage'],['gateway','db']],
  checks:['Граница доверия и субъект доступа определены для каждого пути.','Авторизация проверяется на серверной границе, а не надеждой на UI.','Секреты и содержимое документов не попадают в журналы.'],
  rationalePrompt:'Какие данные пересекают границы и где именно проверяется право на каждую операцию?'
 }),
 'sd-delivery':task({
  title:'Безопасная смена API и схемы базы',
  scenario:'Новая версия API должна выкатиться без несовместимости со старыми клиентами и событиями. Постройте путь изменений и отката.',
  components:['client','lb','api','api2','db','worker','cicd','monitoring','logging','kafka'],
  required:['client','lb','api','db','cicd','monitoring'],
  edges:[['cicd','api'],['client','lb'],['lb','api'],['api','db'],['api','monitoring']],
  forbidden:['kafka'],
  checks:['Совместимость API, событий и схемы проверяется до выката.','Изменения идут по expand → перевод потребителей → contract.','Наблюдение после выката и условия отката определены заранее.'],
  rationalePrompt:'Что произойдёт, если старая и новая версии одновременно прочитают одну базу?'
 }),
 'sd-worked-example':task({
  title:'Сервис коротких ссылок',
  scenario:'Создание и чтение коротких ссылок с заданным сроком жизни. Учебная нагрузка: 2 592 000 запросов в сутки, пик ×3, чтений 90%, hit rate 80%. Соберите схему и проверьте расчёт.',
  components:['client','lb','gateway','api','db','redis','kafka','monitoring'],
  required:['client','gateway','api','db','redis'],
  edges:[['client','gateway'],['gateway','api'],['api','db'],['api','redis']],
  forbidden:['kafka'],
  checks:['Срок жизни и устаревшие ссылки обработаны отдельно от активных.','Уникальность ключа и повторное создание после потери ответа разобраны.','Доступ и ограничения злоупотребления назначением ссылки записаны.'],
  rationalePrompt:'Какие предположения о нагрузке вы сделали и что произойдёт при отказе кеша?',
  calculation:calc(['requests','peak','readPercent','hitPercent'],[
   {metric:'peak',min:85,max:95,label:'Пиковый RPS'},
   {metric:'db',min:20,max:30,label:'Запросы к БД в пике'}
  ],'30 RPS в среднем ×3 в пике; в базу идут записи и промахи чтений.')
 }),
 'sd-worked-notifications':task({
  title:'Доставка уведомлений через провайдера',
  scenario:'События приходят со скоростью 4 000/с 60 секунд, обработка — 3 000/с. После пика приход 1 000/с при обработке 5 000/с. Постройте путь от события до статуса.',
  components:['client','gateway','api','db','kafka','worker','external','monitoring','logging'],
  required:['client','api','db','kafka','worker','external','monitoring'],
  edges:[['client','api'],['api','db'],['api','kafka'],['kafka','worker'],['worker','external'],['worker','monitoring']],
  forbidden:['logging'],
  checks:['Принятие события отделено от фактической доставки провайдером.','Повторы и неопределённый результат внешнего вызова не создают дублей без контроля.','Возраст очереди и ограничение провайдера видны в мониторинге.'],
  rationalePrompt:'Что означает «уведомление отправлено», если провайдер ответил неопределённым результатом?',
  calculation:calc(['arrival','processing','duration'],[
   {metric:'queue',min:55000,max:65000,label:'Ожидающих событий после пика'}
  ],'За пик накопится (4 000 − 3 000) × 60 событий.')
 }),
 'sd-worked-inventory':task({
  title:'Заказ и резерв последнего товара',
  scenario:'Несколько покупателей одновременно заказывают последний товар. Резерв должен соблюдаться атомарно, а внешний платёж не входит в локальную транзакцию.',
  components:['client','gateway','api','db','outbox','kafka','external','worker','monitoring'],
  required:['client','gateway','api','db','outbox','external'],
  edges:[['client','gateway'],['gateway','api'],['api','db'],['db','outbox'],['outbox','kafka'],['api','external']],
  forbidden:['worker'],
  checks:['Инвариант остатка доказуемо не нарушается при конкуренции.','Ключ идемпотентности и срок резерва определены.','Событие после коммита заказа допускает повторную публикацию.'],
  rationalePrompt:'Как расходятся состояния заказа, резерва и оплаты при задержке внешнего ответа?'
 }),
 'sd-worked-media':task({
  title:'Приём и проверка файлов',
  scenario:'До 10 000 файлов в сутки по 5 MiB, хранение 90 дней. Незавершённая и непроверенная загрузка не должна быть видна пользователю как готовая.',
  components:['client','gateway','api','db','storage','worker','redis','monitoring','kafka'],
  required:['client','gateway','api','db','storage','worker'],
  edges:[['client','gateway'],['gateway','api'],['api','storage'],['worker','storage'],['worker','db']],
  forbidden:['kafka','redis'],
  checks:['Состояния загрузки отделяют ожидание, проверку и публикацию.','Права на выдачу проверяются и в момент чтения, и в кеше/ссылке.','Очистка незавершённых загрузок и восстановление метаданных учтены.'],
  rationalePrompt:'Где именно файл становится доступным владельцу и что происходит при сбое проверки?',
  calculation:calc(['records','recordSize','unit'],[
   {metric:'storage',min:4200,max:4600,label:'Сырой объём за 90 дней, GiB'}
  ],'10 000 × 90 файлов по 5 MiB. Индексы, реплики и бэкапы в эту оценку не входят.')
 }),
 'sd-worked-tasks':task({
  title:'API задач для нескольких организаций',
  scenario:'Организации изолированы, задачи меняют параллельно. Идентификатор организации из запроса сам не доказывает право доступа.',
  components:['client','lb','gateway','api','db','redis','monitoring','logging','kafka'],
  required:['client','gateway','api','db','logging'],
  edges:[['client','gateway'],['gateway','api'],['api','db'],['api','logging']],
  forbidden:['kafka'],
  checks:['Членство и роль проверяются на каждом пути доступа.','Конфликт параллельных изменений обнаруживается версией или аналогом.','Журналы не раскрывают чужие данные между организациями.'],
  rationalePrompt:'Как вы докажете, что пользователь не увидит задачу чужой организации?',
  calculation:calc(['requests','peak','readPercent'],[
   {metric:'peak',min:38,max:42,label:'Пиковый RPS'},
   {metric:'write',min:7.5,max:8.5,label:'Записи в пике'}
  ],'864 000 запросов в сутки дают 10 RPS в среднем; пик ×4, чтений 80%.')
 }),
 'sd-worked-rate-limit':task({
  title:'Лимит 10 запросов за минуту',
  scenario:'Не более 10 принятых запросов на учётную запись за 60-секундное окно. Работают несколько экземпляров API, поэтому счётчик не может жить только в памяти одного процесса.',
  components:['client','gateway','api','redis','db','monitoring','logging','kafka'],
  required:['client','gateway','api','redis','monitoring'],
  edges:[['client','gateway'],['gateway','api'],['api','redis'],['api','monitoring']],
  forbidden:['kafka','db'],
  checks:['Субъект, операция и окно определены до выбора алгоритма.','Изменение общего счётчика атомарно при конкурирующих запросах.','Политика при недоступности хранилища выбрана отдельно для операций.'],
  rationalePrompt:'Что значит «принятый запрос» и какая погрешность окна допустима?'
 }),
 'sd-worked-search':task({
  title:'Поиск по каталогу из 3 млн карточек',
  scenario:'Каталог меняется, поиск должен фильтровать доступ и показывать изменения с согласованной задержкой. Одно число карточек не заменяет измерения.',
  components:['client','gateway','api','db','search','worker','kafka','redis','monitoring'],
  required:['client','api','db','kafka','worker','search'],
  edges:[['client','api'],['api','db'],['db','kafka'],['kafka','worker'],['worker','search'],['api','search']],
  forbidden:['redis'],
  checks:['Источник истины, индекс и допустимая устарелость описаны отдельно.','Недоступная карточка не попадает в выдачу из устаревшего индекса.','Перестроение индекса ограничено по нагрузке и проверяет полноту.'],
  rationalePrompt:'Какие запросы и размеры нужны, чтобы честно оценить поисковый кластер?'
 }),
 'sd-worked-chat':task({
  title:'Личные сообщения с порядком в беседе',
  scenario:'Сообщения хранятся 30 дней, пользователи отключаются и переподключаются. Порядок нужен внутри одной беседы, а повторы не должны создавать дубли.',
  components:['client','gateway','api','db','redis','kafka','worker','monitoring','logging'],
  required:['client','gateway','api','db','monitoring'],
  edges:[['client','gateway'],['gateway','api'],['api','db'],['api','monitoring']],
  forbidden:['kafka','worker'],
  checks:['Участие в беседе и доступ к истории проверяются на сервере.','Порядок и идентификатор сообщения определены для одной беседы.','После разрыва клиент восстанавливает события без дублей и пропусков.'],
  rationalePrompt:'Что происходит при повторной отправке, разрыве соединения и истечении 30 дней?'
 })
};

const calculationDefaults={
 'sd-capacity':{requests:8640000,peak:3,readPercent:80,hitPercent:60},
 'sd-cache':{requests:86400000,peak:1,readPercent:90,hitPercent:90},
 'sd-queues':{arrival:5000,processing:3000,duration:120},
 'sd-worked-example':{requests:2592000,peak:3,readPercent:90,hitPercent:80},
 'sd-worked-notifications':{arrival:4000,processing:3000,duration:60},
 'sd-worked-media':{records:900000,recordSize:5*1024**2,unit:'GiB'},
 'sd-worked-tasks':{requests:864000,peak:4,readPercent:80}
};
for(const [id,values] of Object.entries(calculationDefaults)){
 const task=systemDesignTasks[id];
 if(task?.calculation)task.calculation.model={...defaultInputs,...values};
}

const edgeKey=edge=>Array.isArray(edge)?edge.join('→'):`${edge.from}→${edge.to}`;
export function systemDesignTaskForLesson(lessonId){return Object.hasOwn(systemDesignTasks,lessonId)?systemDesignTasks[lessonId]:null}
export function normalizeTaskEdges(edges=[]){return edges.map(edge=>Array.isArray(edge)?{from:edge[0],to:edge[1]}:{from:edge.from,to:edge.to})}
export function validateSystemDesignTasks(lessons){
 const errors=[];
 for(const lesson of lessons){
  if(lesson.module!=='system-design')continue;
  const task=systemDesignTaskForLesson(lesson.id);
  if(!task){errors.push(`${lesson.id}: нет задания на построение системы`);continue}
  const keys=new Set();
  for(const c of task.components){
   if(!c||typeof c.key!=='string'||!c.key||keys.has(c.key)||!c.label?.trim()||!componentTypes.includes(c.type))errors.push(`${lesson.id}: некорректный компонент задания`);
   else keys.add(c.key);
  }
  for(const key of [...task.required,...task.forbidden])if(!keys.has(key))errors.push(`${lesson.id}: обязательный/запрещённый компонент ${key} отсутствует в палитре`);
  for(const edge of [...task.edges,...task.forbiddenEdges])if(!keys.has(edge[0])||!keys.has(edge[1])||edge[0]===edge[1])errors.push(`${lesson.id}: некорректная связь задания ${edge.join('→')}`);
  if(!Array.isArray(task.checks)||task.checks.length<3)errors.push(`${lesson.id}: мало критериев самопроверки`);
  if(task.calculation){
   const result=calculate({...defaultInputs,...task.calculation.model});
   if(!result)errors.push(`${lesson.id}: некорректный расчёт задания`);
   for(const expected of task.calculation.expected||[])if(!Object.hasOwn(result,expected.metric)||!(expected.min<=expected.max))errors.push(`${lesson.id}: некорректное ожидание расчёта ${expected.metric}`);
  }
 }
 for(const [id,task] of Object.entries(systemDesignTasks))if(!lessons.some(l=>l.id===id&&l.module==='system-design'))errors.push(`${id}: задание без главы System Design`);
 return errors;
}
export function evaluateSystemDesignTask(task,state={}){
 const issues=[];
 const included=new Set(Object.entries(state.components||{}).filter(([,enabled])=>enabled).map(([key])=>key));
 const byKey=new Map(task.components.map(c=>[c.key,c]));
 const label=key=>byKey.get(key)?.label||key;
 for(const key of task.required)if(!included.has(key))issues.push({id:'node:'+key,label:'Добавьте компонент',detail:label(key)+' обязателен для этой схемы.',passed:false});
 for(const key of task.forbidden)if(included.has(key))issues.push({id:'forbidden:'+key,label:'Уберите компонент',detail:label(key)+' не нужен и усложняет выбранное решение.',passed:false});
 const edges=normalizeTaskEdges(state.edges||[]);
 const present=new Set(edges.map(edgeKey));
 for(const edge of task.edges)if(!present.has(edgeKey(edge)))issues.push({id:'edge:'+edgeKey(edge),label:'Добавьте связь',detail:`${label(edge[0])} → ${label(edge[1])}`,passed:false});
 for(const edge of task.forbiddenEdges)if(present.has(edgeKey(edge)))issues.push({id:'forbidden-edge:'+edgeKey(edge),label:'Уберите связь',detail:`${label(edge[0])} → ${label(edge[1])} обходит нужную границу.`,passed:false});
 const calculation=task.calculation?calculate({...defaultInputs,...task.calculation.model,...(state.model||{})}):null;
 const calculations=[];
 if(task.calculation){
  if(!calculation)issues.push({id:'calculation',label:'Проверьте расчёт',detail:'Значения нагрузки некорректны.',passed:false});
  else for(const expected of task.calculation.expected){
   const value=calculation[expected.metric],passed=value>=expected.min&&value<=expected.max;
   calculations.push({metric:expected.metric,label:expected.label,value,passed,min:expected.min,max:expected.max});
   if(!passed)issues.push({id:'calculation:'+expected.metric,label:'Исправьте расчёт',detail:`${expected.label}: сейчас ${value}, допустимый ориентир ${expected.min}–${expected.max}.`,passed:false});
  }
 }
 const rationale=typeof state.rationale==='string'?state.rationale.trim():'';
 const minRationale=task.minRationale||60;
 if(rationale.length<minRationale)issues.push({id:'rationale',label:'Обоснование слишком короткое',detail:`Напишите минимум ${minRationale} символов: сейчас ${rationale.length}.`,passed:false});
 for(const check of task.checks)if(!state.checks?.[check.id])issues.push({id:'self-check:'+check.id,label:'Критерий не отмечен',detail:check.label,passed:false});
 return {passed:issues.length===0,issues,calculations,calculation};
}
