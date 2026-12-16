export type VatDocument = {
  kind: string;
  saleType: string | null;
  form120: string | null;
  base5: number;
  base10: number;
  vat5: number;
  vat10: number;
  exempt: number;
  current: boolean;
};

export function collect120(documents: VatDocument[], retentions: number) {
  const boxes: Record<number, number> = { 52: retentions };
  const add = (box: number, amount: number) => { boxes[box] = (boxes[box] ?? 0) + amount; };
  for (const doc of documents) {
    const { kind, current, base5, base10, vat5, vat10, exempt } = doc;
    const agricultural = doc.saleType === "PRODUCTOS_AGRICOLAS";
    const exportBox = { EXP_PRODUCTOS_AGRICOLAS: 152, FLETE_INTERNACIONAL: 153, EXPORTACION_OTROS: 14 }[
      doc.saleType as "EXP_PRODUCTOS_AGRICOLAS" | "FLETE_INTERNACIONAL" | "EXPORTACION_OTROS"
    ];
    if (kind === "SALE" && exportBox) {
      if (current) add(exportBox, exempt + base10 + base5);
      add(exportBox === 152 ? 162 : exportBox === 153 ? 163 : 29, exempt + base10 + base5);
      continue;
    }
    if (kind === "SALE" || kind === "PURCHASE_CREDIT_NOTE") {
      const adjustment = kind === "PURCHASE_CREDIT_NOTE";
      add(160, base10 + (agricultural ? 0 : base5));
      if (agricultural) add(161, base5);
      add(26, exempt);
      if (!current) continue;
      add(adjustment ? 15 : 10, base10);
      add(adjustment ? 23 : 22, vat10);
      add(agricultural ? (adjustment ? 154 : 150) : (adjustment ? 155 : 151), base5);
      add(agricultural ? (adjustment ? 158 : 156) : (adjustment ? 159 : 157), vat5);
      add(adjustment ? 17 : 12, exempt);
      continue;
    }
    if (!current) continue;
    if (kind === "SALE_CREDIT_NOTE") {
      add(34, base5); add(37, base10); add(42, vat5 + vat10); add(63, exempt);
    } else if (doc.form120 === "DIRECTO") {
      add(32, base5); add(35, base10); add(38, vat5 + vat10);
    } else if (doc.form120 === "INDISTINTO") {
      add(33, base5); add(36, base10); add(39, vat5 + vat10);
    } else if (doc.form120 === "EXONERADO") {
      add(59, base10); add(65, vat10); add(60, base5); add(66, vat5); add(62, exempt);
    }
  }
  return boxes;
}
