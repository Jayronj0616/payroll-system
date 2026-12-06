import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

// Read-only feed for the Jaravel budget tracker: payroll totals per payroll
// date and per group, for ONE account only (BUDGET_ACCOUNT_NAME). Protected
// by its own bearer key, like the cron route — it has no session cookie.
const DEFAULT_ACCOUNT_NAME = "Jay Ron — Payroll";
const MAX_DATES = 24;

function authorized(header: string | null, key: string): boolean {
  const expected = Buffer.from(`Bearer ${key}`);
  const given = Buffer.from(header ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: NextRequest) {
  const key = process.env.BUDGET_API_KEY;
  if (!key) {
    return NextResponse.json({ error: "BUDGET_API_KEY not configured" }, { status: 500 });
  }
  if (!authorized(request.headers.get("authorization"), key)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseServerClient();
  const accountName = process.env.BUDGET_ACCOUNT_NAME || DEFAULT_ACCOUNT_NAME;
  const { data: account, error: accountError } = await supabase
    .from("accounts")
    .select("id")
    .eq("name", accountName)
    .maybeSingle();
  if (accountError) return NextResponse.json({ error: accountError.message }, { status: 500 });
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 500 });

  const [payrolls, employees, groups] = await Promise.all([
    supabase
      .from("payrolls")
      .select("payroll_date, total_salary, employee_id")
      .eq("account_id", account.id)
      .order("payroll_date", { ascending: false })
      .limit(5000),
    supabase.from("employees").select("id, payroll_group_id").eq("account_id", account.id),
    supabase.from("payroll_groups").select("id, name").eq("account_id", account.id),
  ]);
  const failed = payrolls.error ?? employees.error ?? groups.error;
  if (failed) return NextResponse.json({ error: failed.message }, { status: 500 });

  const groupName = new Map((groups.data ?? []).map((g) => [g.id, g.name as string]));
  const employeeGroup = new Map(
    (employees.data ?? []).map((e) => [e.id, groupName.get(e.payroll_group_id) ?? "No group"]),
  );

  // date -> group -> { cents, employees }
  const byDate = new Map<string, Map<string, { totalCents: number; employees: number }>>();
  for (const p of payrolls.data ?? []) {
    const date = String(p.payroll_date);
    if (!byDate.has(date) && byDate.size >= MAX_DATES) continue;
    const group = employeeGroup.get(p.employee_id) ?? "No group";
    const groupsForDate = byDate.get(date) ?? new Map();
    const row = groupsForDate.get(group) ?? { totalCents: 0, employees: 0 };
    row.totalCents += Math.round(Number(p.total_salary) * 100);
    row.employees += 1;
    groupsForDate.set(group, row);
    byDate.set(date, groupsForDate);
  }

  const runs = [...byDate.entries()].map(([payrollDate, g]) => ({
    payrollDate,
    groups: [...g.entries()]
      .map(([group, v]) => ({ group, ...v }))
      .sort((a, b) => a.group.localeCompare(b.group)),
  }));

  return NextResponse.json({ runs }, { headers: { "Cache-Control": "no-store" } });
}
