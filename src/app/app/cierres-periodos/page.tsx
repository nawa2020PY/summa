import { redirect } from "next/navigation";

export default function AccountingPeriodsRedirect() {
  redirect("/app/movimientos/cierres/periodo-mensual");
}
