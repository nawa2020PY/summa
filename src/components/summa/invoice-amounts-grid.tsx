"use client";

import type { ReactNode } from "react";
import { MoneyInput } from "@/components/summa/money-input";
import { Label } from "@/components/ui/label";

const READONLY_BOX =
  "flex h-8 w-32 shrink-0 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]";
const LABEL = "w-20 shrink-0 whitespace-nowrap";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <Label className={LABEL}>{label}</Label>
      {children}
    </div>
  );
}

function Value({ value, bold }: { value: string; bold?: boolean }) {
  return (
    <div className={`${READONLY_BOX}${bold ? " font-semibold" : ""}`}>
      {value}
    </div>
  );
}

export type InvoiceAmountsGridProps = {
  decimals: number;
  readOnly: boolean;
  basesDisabled?: boolean;
  base10: string;
  onBase10: (v: string) => void;
  base5: string;
  onBase5: (v: string) => void;
  exempt: string;
  onExempt: (v: string) => void;
  vat10: string;
  vat5: string;
  totalIva: string;
  gross: string;
  total: string;
  rounding: string;
  onRounding: (v: string) => void;
  /** Cuarta columna opcional (p. ej. Pagado / Cobrado y Saldo en facturas). */
  extra?: Array<{ label: string; value: string; bold?: boolean }>;
  hint?: string;
};

/**
 * Montos de comprobantes en columnas compactas, sin scroll horizontal:
 * Grav. 10% / Grav. 05% / Exentas | I.V.A. 10% / I.V.A. 05% / Total I.V.A. |
 * Valor Bruto / Valor Total / Redondeo.
 */
export function InvoiceAmountsGrid(props: InvoiceAmountsGridProps) {
  const bases = [
    ["Grav. 10%", props.base10, props.onBase10],
    ["Grav. 05%", props.base5, props.onBase5],
    ["Exentas", props.exempt, props.onExempt],
  ] as const;
  return (
    <>
      <div className="flex flex-nowrap items-start gap-x-3">
        <div className="space-y-2">
          {bases.map(([label, value, setter]) => (
            <Row key={label} label={label}>
              <MoneyInput
                className="w-32 shrink-0"
                disabled={props.readOnly || props.basesDisabled}
                decimals={props.decimals}
                value={value}
                onChange={setter}
              />
            </Row>
          ))}
        </div>
        <div className="space-y-2">
          <Row label="I.V.A. 10%">
            <Value value={props.vat10} />
          </Row>
          <Row label="I.V.A. 05%">
            <Value value={props.vat5} />
          </Row>
          <Row label="Total I.V.A.">
            <Value value={props.totalIva} />
          </Row>
        </div>
        <div className="space-y-2">
          <Row label="Valor Bruto">
            <Value value={props.gross} />
          </Row>
          <Row label="Valor Total">
            <Value value={props.total} bold />
          </Row>
          <Row label="Redondeo">
            <MoneyInput
              className="w-32 shrink-0"
              disabled={props.readOnly}
              allowNegative
              decimals={props.decimals}
              value={props.rounding}
              onChange={props.onRounding}
            />
          </Row>
        </div>
        {props.extra?.length ? (
          <div className="space-y-2">
            {props.extra.map((e) => (
              <Row key={e.label} label={e.label}>
                <Value value={e.value} bold={e.bold} />
              </Row>
            ))}
          </div>
        ) : null}
      </div>
      {props.hint ? (
        <p className="text-[11px] text-black/45">{props.hint}</p>
      ) : null}
    </>
  );
}
