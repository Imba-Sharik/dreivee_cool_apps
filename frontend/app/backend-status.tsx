"use client";

import { CircleHelp, Server, RefreshCw } from "lucide-react";
import { useGetHealth } from "@/shared/api/generated/hooks/useGetHealth";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/shared/ui/tooltip";

const states = {
  loading: {
    label: "Проверяем связь…",
    hint: "Ожидаем ответ сервера.",
    style: "bg-stone-100 text-stone-700",
  },
  success: {
    label: "Сервис доступен",
    hint: "Сервер ответил и подтвердил связь с PostgreSQL и Redis.",
    style: "bg-[#e7f4de] text-[#315c29]",
  },
  error: {
    label: "Сервис недоступен",
    hint: "Не удалось подтвердить связь с сервером или его хранилищами.",
    style: "bg-red-50 text-red-800",
  },
};

export function BackendStatus() {
  const { data, isError, isFetching, isPending, refetch } = useGetHealth({
    client: { baseURL: process.env.NEXT_PUBLIC_API_ORIGIN },
    query: { retry: false, networkMode: "always" },
  });

  const checking = isPending || isFetching;
  const available = !isError && data?.status === "ok";
  const state = checking ? states.loading : available ? states.success : states.error;

  return (
    <section aria-label="Связь с сервером" className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 sm:px-10">
      <h2 className="flex items-center gap-3 font-semibold"><Server size={19} aria-hidden="true" />Связь с сервером</h2>
      <div className="flex flex-wrap items-center gap-2">
        <span className="sr-only" role="status">{state.label}</span>
        <Popover>
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <button type="button" className={`status-trigger ${state.style}`}>
                    <span aria-hidden="true" className="size-2 rounded-full bg-current" />
                    {state.label}<CircleHelp size={15} aria-hidden="true" />
                  </button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-64">{state.hint} Нажмите для подробностей.</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <PopoverContent align="end" aria-label="Подробности проверки" className="space-y-2">
            <h3 className="font-semibold">Проверка соединения</h3>
            <p className="text-sm">{state.hint}</p>
            <code className="text-xs text-muted-foreground">GET /api/health/</code>
          </PopoverContent>
        </Popover>
        {!checking && !available && (
          <Button type="button" onClick={() => void refetch()}><RefreshCw size={15} />Повторить</Button>
        )}
      </div>
    </section>
  );
}
