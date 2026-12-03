const uberEarnings = "https://www.uber.com/us/en/drive/how-much-drivers-make/";
const uberTrends = "https://www.uber.com/ca/en/drive/driver-app/earnings-trends/";
const uberImages = "https://tb-static.uber.com/prod/udam-assets/";
const grabEarnings = "https://www.grab.com/my/clearer-and-organised-transactions/";
const grabHotspot = "https://www.grab.com/inside-grab/stories/new-hotspot-navigation-feature-shows-drivers-where-they-need-to-be/";
const grabImages = "https://msmdraftbackup.files.wordpress.com/2021/04/";

export const driverScreens = {
  uber: {
    earnings: [
      { title: "Итог недели", description: "Водитель видит сумму за неделю, столбцы по дням, время на линии и число поездок. В приложении нажатие на день открывает его детализацию.",
        image: uberImages + "04d760ac-79a5-471b-98ba-0bd6e025859a.png", source: uberEarnings },
      { title: "Итог сессии", description: "После выхода с линии Uber показывает заработок за этот выезд, его длительность и сколько из предложенных поездок водитель выполнил.",
        image: uberImages + "9d967728-ee27-454c-9793-87f059cac7eb.png", source: uberEarnings },
    ],
    demand: [
      { title: "Карта ожидания заказа", description: "В американском примере красный цвет обозначает самое короткое ожидание, оранжевый и жёлтый — более долгое. Фиолетовый отмечает зоны доплаты.",
        image: uberImages + "2ad625af-f3d6-4d71-95f3-7753f27a27de.png", source: uberEarnings },
      { title: "Где обычно выше заработок", description: "В Earnings Trends водитель выбирает район на карте. Оценка опирается на заработок водителей в этой зоне за предыдущие четыре недели.",
        image: uberImages + "e3efa795-4e15-4a54-b1f7-7905c1e11cbe.png", source: uberTrends },
      { title: "В какие часы выезжать", description: "После выбора района почасовой график помогает спланировать начало смены или перерыв.",
        image: uberImages + "88380ad7-a9e6-4116-a3d0-21a55c70bde8.png", source: uberTrends },
    ],
  },
  grab: {
    earnings: [
      { title: "Заработок за поездку", description: "В примере Grab Malaysia пассажир платит 65 ринггитов. Водитель видит 52 после комиссии, а в деталях заказа — тариф и удержанные 13.",
        image: grabImages + "transport-flow-v5a-1.png", source: grabEarnings },
      { title: "Операции кошелька", description: "В истории кошелька водитель проверяет отдельные начисления и удержания. Подписи различают заработок за поездку, чаевые, бонусы и комиссию.",
        image: grabImages + "wallet-transaction-label-v2.png", source: grabEarnings },
    ],
    demand: [
      { title: "Куда ехать за следующим заказом", description: "Пока водитель свободен, Grab выделяет кругом ближайшую зону высокого спроса. Подсказка использует текущие запросы пассажиров и помогает выбрать направление.",
        image: "https://assets.grab.com/wp-content/uploads/sites/4/2023/05/15173642/Hotspot-1536x1536.png", source: grabHotspot },
    ],
  },
};
