export const FACTORY_LABELS = ["owner-held", "needs-owner", "self-healing"] as const;
export type FactoryLabel = (typeof FACTORY_LABELS)[number];
