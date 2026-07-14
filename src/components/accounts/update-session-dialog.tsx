"use client";

import { Hash, KeyRound, LoaderCircle } from "lucide-react";
import { FormEvent, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/client-api";
import type { AccountView } from "@/lib/client-types";

export function UpdateSessionDialog({
  account,
  open,
  onClose,
  onUpdated,
}: {
  account: AccountView;
  open: boolean;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  if (!open) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const data = new FormData(event.currentTarget);
    const session = String(data.get("session") ?? "").trim();
    const apiUser = String(data.get("apiUser") ?? "").trim();
    try {
      await apiFetch(`/api/accounts/${account.id}`, {
        method: "PUT",
        body: JSON.stringify({
          session: session || undefined,
          apiUser: apiUser || undefined,
        }),
      });
      toast.success("凭证已更新");
      await onUpdated();
      onClose();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "更新凭证失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <form onSubmit={submit} className="w-full max-w-lg rounded-md border bg-white p-5 shadow-lg">
        <div className="mb-4">
          <h2 className="text-lg font-semibold">更新凭证</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            账号「{account.username}」失效后，请重新复制 session 与 New-Api-User。
          </p>
        </div>

        <div className="space-y-4">
          <label className="block space-y-2 text-sm font-semibold">
            New-Api-User
            <div className="relative">
              <Hash className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-10 font-data"
                name="apiUser"
                defaultValue={account.apiUser}
                placeholder="例如：12345"
                autoComplete="off"
                inputMode="numeric"
              />
            </div>
          </label>

          <label className="block space-y-2 text-sm font-semibold">
            Session Cookie
            <div className="relative">
              <KeyRound className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
              <textarea
                name="session"
                rows={5}
                placeholder="粘贴新的 session 值（可不改则留空）"
                className="min-h-[120px] w-full rounded-md border bg-white px-10 py-3 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          </label>
        </div>

        {error && (
          <p role="alert" className="mt-4 rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={loading} onClick={onClose}>
            取消
          </Button>
          <Button disabled={loading}>
            {loading && <LoaderCircle className="h-4 w-4 animate-spin" />}
            {loading ? "验证中" : "保存"}
          </Button>
        </div>
      </form>
    </div>
  );
}
