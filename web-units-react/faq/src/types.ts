/** One question of a FAQ and its answer, both plain text. */
export interface FaqItem {
  q: string;
  a: string;
}

/** Questions under one heading. */
export interface FaqGroup {
  heading: string;
  items: FaqItem[];
}
