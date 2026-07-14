import { LoaderCircle, Play, Plus } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

export function QuickActions({ checking, disabled, onCheckin }: { checking: boolean; disabled: boolean; onCheckin: () => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={onCheckin} disabled={checking || disabled}>
        {checking ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
        {checking ? "正在签到" : "全部签到"}
      </Button>
      <Button asChild variant="outline">
        <Link href="/accounts/add"><Plus className="h-4 w-4" />添加账号</Link>
      </Button>
    </div>
  );
}
