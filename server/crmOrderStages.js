// Commercial stages track the conversation, not payment or physical fulfillment.
export const COMMERCIAL_ORDER_STAGES = Object.freeze([
  "Ожидаем ответ", "Отправлено КП", "Ожидаем оплату", "На тесте",
]);

export const CRM_STAGES = Object.freeze([
  "Новый запрос", "Расчёт", "Ожидаем ответ", "Отправлено КП", "Согласовано",
  "Ожидаем оплату", "На тесте", "В производстве", "Готово", "Доставка", "Завершено",
]);

export function isCommercialOrderStage(stage) {
  return COMMERCIAL_ORDER_STAGES.includes(stage);
}

export function mapCrmStageToOrder(stage) {
  if (isCommercialOrderStage(stage)) return null;
  if (stage === "Завершено") return "Выполнен";
  if (stage === "Доставка") return "Отправлен";
  if (stage === "Готово") return "Собран";
  if (["Расчёт", "Согласовано", "В производстве"].includes(stage)) return "В работе";
  return "Новый";
}
