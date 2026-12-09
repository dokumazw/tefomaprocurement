/** What a supplier's question on an RFQ is about. */
export const CLARIFICATION_TOPICS = ['specification', 'quantity', 'delivery', 'commercial', 'other'] as const;
export type ClarificationTopic = (typeof CLARIFICATION_TOPICS)[number];

export const CLARIFICATION_TOPIC_LABELS: Record<ClarificationTopic, string> = {
  specification: 'Specification or description',
  quantity: 'Quantity or unit',
  delivery: 'Delivery',
  commercial: 'Price, payment or terms',
  other: 'Something else'
};
