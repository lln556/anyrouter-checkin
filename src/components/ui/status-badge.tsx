import { Badge } from "./badge";

export function StatusBadge({ success, idle = false }: { success?: boolean; idle?: boolean }) {
  if (idle) return <Badge className="border-neutral-200 bg-neutral-50 text-neutral-600">未签到</Badge>;
  return success ? (
    <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">成功</Badge>
  ) : (
    <Badge className="border-red-200 bg-red-50 text-red-700">失败</Badge>
  );
}
