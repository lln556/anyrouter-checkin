"use client";

import { LogOut, Router } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/auth-provider";

export function Header() {
  const { user, logout } = useAuth();
  const roleLabel = user?.role === "admin" ? "管理员" : "普通用户";

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b bg-white/95 px-4 backdrop-blur md:h-20 md:px-8">
      <div className="flex items-center gap-3 md:hidden">
        <div className="grid h-8 w-8 place-items-center rounded-md bg-[#13201c] text-white">
          <Router className="h-4 w-4" />
        </div>
        <span className="text-sm font-bold">AnyRouter 签到台</span>
      </div>
      <div className="hidden md:block">
        <p className="text-xs font-semibold uppercase text-muted-foreground">北京时间</p>
        <p className="font-data text-sm text-foreground">
          {new Intl.DateTimeFormat("zh-CN", { dateStyle: "long", timeZone: "Asia/Shanghai" }).format(new Date())}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <div className="hidden text-right sm:block">
          <p className="text-sm font-semibold">{user?.username ?? ""}</p>
          <p className="text-xs text-muted-foreground">{roleLabel}</p>
        </div>
        <Button variant="ghost" size="icon" title="退出登录" aria-label="退出登录" onClick={() => void logout()}>
          <LogOut className="h-4 w-4" />
        </Button>
      </div>
    </header>
  );
}
