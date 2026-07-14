"use client";

import { Bell, History, LayoutDashboard, Router, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useAuth } from "@/components/auth/auth-provider";
import { cn } from "@/lib/utils";

export const baseNavigation = [
  { href: "/", label: "概览", icon: LayoutDashboard },
  { href: "/accounts", label: "账号", icon: Router },
  { href: "/logs", label: "签到记录", icon: History },
  { href: "/settings", label: "通知", icon: Bell },
];

const adminNavigation = [{ href: "/admin/accounts", label: "平台账号", icon: ShieldCheck }];

export const navigation = baseNavigation;

export function getNavigationItems(role?: string) {
  return role === "admin" ? [...baseNavigation, ...adminNavigation] : baseNavigation;
}

export function Sidebar() {
  const pathname = usePathname();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const items = isAdmin ? getNavigationItems(user.role) : baseNavigation;

  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-white/10 bg-[#13201c] text-white md:block">
      <div className="flex h-20 items-center gap-3 border-b border-white/10 px-6">
        <div className="grid h-9 w-9 place-items-center rounded-md bg-[#18a477] text-white">
          <Router className="h-5 w-5" />
        </div>
        <div>
          <p className="text-sm font-bold">AnyRouter</p>
          <p className="text-xs text-white/55">签到控制台</p>
        </div>
      </div>
      <nav className="space-y-1 p-3" aria-label="主导航">
        {items.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex h-11 items-center gap-3 rounded-md px-3 text-sm font-medium text-white/65 transition-colors hover:bg-white/8 hover:text-white",
                active && "bg-white/10 text-white",
              )}
            >
              <item.icon className={cn("h-4 w-4", active && "text-[#36d4a2]")} />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="absolute inset-x-5 bottom-5 border-t border-white/10 pt-4">
        <div className="flex items-center gap-2 text-xs text-white/50">
          <span className="h-2 w-2 rounded-full bg-[#36d4a2]" />
          每日 00:05 自动签到
        </div>
      </div>
    </aside>
  );
}
