import { CircleCheckBig, CircleDollarSign, Router } from "lucide-react";

import { formatMoney } from "@/lib/format";

const stats = [
  { key: "accounts", label: "有效账号", icon: Router },
  { key: "success", label: "今日成功", icon: CircleCheckBig },
  { key: "balance", label: "账号总余额", icon: CircleDollarSign },
] as const;

export function StatsCards({ accounts, successes, balance }: { accounts: number; successes: number; balance: number }) {
  const values = { accounts: String(accounts), success: String(successes), balance: formatMoney(balance) };
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {stats.map((stat) => (
        <section key={stat.key} className="rounded-md border bg-white p-5 shadow-sm">
          <div className="mb-5 flex items-center justify-between">
            <p className="text-sm font-medium text-muted-foreground">{stat.label}</p>
            <stat.icon className="h-4 w-4 text-primary" />
          </div>
          <p className="font-data text-3xl font-semibold">{values[stat.key]}</p>
        </section>
      ))}
    </div>
  );
}
