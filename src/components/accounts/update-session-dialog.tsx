"use client";

import { KeyRound, LoaderCircle } from "lucide-react";
import { FormEvent, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
    const accessToken = String(data.get("accessToken") ?? "").trim();
    try {
      await apiFetch(`/api/accounts/${account.id}`, {
        method: "PUT",
        body: JSON.stringify({ accessToken }),
      });
      toast.success("访问令牌已更新");
      await onUpdated();
      onClose();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "更新访问令牌失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <form onSubmit={submit} className="w-full max-w-lg rounded-md border bg-white p-5 shadow-lg">
        <div className="mb-4">
          <h2 className="text-lg font-semibold">更新访问令牌</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            为账号「{account.username}」粘贴 AnyRouter「安全 → 访问令牌（Access tokens）」中生成的
            <code className="mx-1 rounded bg-muted px-1 py-0.5 text-xs">nap_</code>
            令牌（需勾选 <code className="mx-0.5 text-xs">profile:read</code>、
            <code className="mx-0.5 text-xs">wallet:read</code>、
            <code className="mx-0.5 text-xs">wallet:write</code>）。
          </p>
        </div>

        <div className="space-y-4">
          <label className="block space-y-2 text-sm font-semibold">
            访问令牌（Personal Access Token）
            <div className="relative">
              <KeyRound className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
              <textarea
                name="accessToken"
                required
                rows={4}
                placeholder="粘贴以 nap_ 开头的访问令牌"
                className="min-h-[112px] w-full rounded-md border bg-white px-10 py-3 font-data text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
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
