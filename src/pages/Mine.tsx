import { useNavigate } from "react-router";
import AppHeader from "@/components/AppHeader";
import CircuitCard from "@/components/CircuitCard";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Globe, Loader2, Lock, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

export default function Mine() {
  const { isAuthenticated, isLoading: authLoading } = useAuth({ redirectOnUnauthenticated: true });
  const navigate = useNavigate();
  const utils = trpc.useUtils();
  const list = trpc.circuits.listMine.useQuery(undefined, { enabled: isAuthenticated });
  const remove = trpc.circuits.remove.useMutation({
    onSuccess: () => {
      toast.success("已删除");
      utils.circuits.listMine.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const togglePublic = trpc.circuits.update.useMutation({
    onSuccess: () => {
      utils.circuits.listMine.invalidate();
      utils.circuits.listPublic.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  if (authLoading || !isAuthenticated) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <AppHeader />
      <main className="mx-auto max-w-6xl px-4 py-10">
        <div className="mb-6 flex items-end justify-between">
          <div>
            <div className="label-caps mb-1">MY WORKSHOP</div>
            <h1 className="text-lg font-semibold">我的电路</h1>
          </div>
          <Button size="sm" onClick={() => navigate("/editor")}>
            <Plus className="mr-1 h-4 w-4" /> 新建电路
          </Button>
        </div>

        {list.isLoading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="aspect-[8/7] animate-pulse rounded-sm border border-border bg-card" />
            ))}
          </div>
        ) : list.data && list.data.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {list.data.map((c) => (
              <CircuitCard
                key={c.id}
                circuit={{ ...c, description: c.description ?? null }}
                footer={
                  <span className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        togglePublic.mutate({ id: c.id, isPublic: c.isPublic !== "1" })
                      }
                      className="flex h-8 items-center gap-1 rounded-sm px-2 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                      title={c.isPublic === "1" ? "取消公开" : "公开"}
                    >
                      {c.isPublic === "1" ? <Lock className="h-3.5 w-3.5" /> : <Globe className="h-3.5 w-3.5" />}
                      {c.isPublic === "1" ? "设为私有" : "公开"}
                    </button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <button
                          className="flex h-8 items-center rounded-sm px-2 text-[11px] text-muted-foreground transition-colors hover:text-destructive"
                          title="删除"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </AlertDialogTrigger>
                      <AlertDialogContent className="bg-card">
                        <AlertDialogHeader>
                          <AlertDialogTitle>删除「{c.name}」？</AlertDialogTitle>
                          <AlertDialogDescription>删除后无法恢复，公开链接也会一并失效。</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>取消</AlertDialogCancel>
                          <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={() => remove.mutate({ id: c.id })}
                          >
                            确认删除
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </span>
                }
              />
            ))}
          </div>
        ) : (
          <div className="rounded-sm border border-dashed border-border px-6 py-16 text-center">
            <p className="font-pixel text-xs text-primary">WORKSHOP EMPTY</p>
            <p className="mt-3 text-sm text-muted-foreground">还没有保存过电路，去编辑器里搭一个吧。</p>
            <Button className="mt-6" onClick={() => navigate("/editor")}>
              <Plus className="mr-1 h-4 w-4" /> 新建电路
            </Button>
          </div>
        )}
      </main>
    </div>
  );
}
