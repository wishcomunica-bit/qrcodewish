import { useMemo, useState } from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { PlusCircle, ArrowRight, ExternalLink, QrCode, History, Activity } from 'lucide-react';
import type {
  ActivityLogRecord,
  AppPage,
  QrCodeRecord,
  RedirectHistoryRecord,
  ScanEventRecord,
} from '../types';
import { formatDateTimeBr, toDayKey } from '../utils/validation';
import { getVercelQrDestination } from '../utils/vercelQrCatalog';

interface DashboardPageProps {
  qrCodes: QrCodeRecord[];
  scanEvents: ScanEventRecord[];
  redirectHistory: RedirectHistoryRecord[];
  activityLogs: ActivityLogRecord[];
  onNavigate: (page: AppPage) => void;
  onInspectQrStats: (qrId: string) => void;
}

type DateRangePreset = '7d' | '30d' | '90d' | '12m' | 'custom';

export function DashboardPage({
  qrCodes,
  scanEvents,
  redirectHistory,
  activityLogs,
  onNavigate,
  onInspectQrStats,
}: DashboardPageProps) {
  const [range, setRange] = useState<DateRangePreset>('30d');
  const todayStr = toDayKey(new Date());
  const thirtyAgo = new Date();
  thirtyAgo.setDate(thirtyAgo.getDate() - 29);
  const [customStart, setCustomStart] = useState(toDayKey(thirtyAgo));
  const [customEnd, setCustomEnd] = useState(todayStr);

  // Exclude logically archived items from active portfolio KPIs while keeping scan history accurate
  const visibleQrs = useMemo(() => qrCodes.filter((q) => q.status !== 'archived'), [qrCodes]);

  const kpis = useMemo(() => {
    const totalCreated = visibleQrs.length;
    const active = visibleQrs.filter((q) => q.status === 'active').length;
    const disabled = visibleQrs.filter((q) => q.status === 'disabled').length;
    const withoutTarget = visibleQrs.filter((q) => !getVercelQrDestination(q.slug)).length;

    const totalScansFromCounters = qrCodes.reduce((sum, q) => sum + (q.scanCount || 0), 0);
    const totalScans = Math.max(totalScansFromCounters, scanEvents.length);

    const todayKey = toDayKey(new Date());
    const scansToday = scanEvents.filter((ev) => ev.dayKey === todayKey).length;

    const cutoff30 = new Date();
    cutoff30.setDate(cutoff30.getDate() - 30);
    const scansLast30 = scanEvents.filter(
      (ev) => ev.scannedAt && ev.scannedAt.getTime() >= cutoff30.getTime()
    ).length;

    return {
      totalCreated,
      active,
      disabled,
      totalScans,
      scansToday,
      scansLast30,
      withoutTarget,
    };
  }, [visibleQrs, qrCodes, scanEvents]);

  const chartData = useMemo(() => {
    const end = range === 'custom' && customEnd ? new Date(`${customEnd}T23:59:59`) : new Date();
    const start = new Date(end);

    if (range === '7d') start.setDate(end.getDate() - 6);
    else if (range === '30d') start.setDate(end.getDate() - 29);
    else if (range === '90d') start.setDate(end.getDate() - 89);
    else if (range === '12m') start.setMonth(end.getMonth() - 11, 1);
    else if (range === 'custom' && customStart) {
      const parsedStart = new Date(`${customStart}T00:00:00`);
      if (!Number.isNaN(parsedStart.getTime())) start.setTime(parsedStart.getTime());
    }

    if (range === '12m') {
      // Group by YYYY-MM over 12 months
      const buckets = new Map<string, number>();
      const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
      for (let i = 0; i < 12; i++) {
        const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
        buckets.set(key, 0);
        cursor.setMonth(cursor.getMonth() + 1);
      }
      for (const ev of scanEvents) {
        const monthKey = ev.dayKey.slice(0, 7);
        if (buckets.has(monthKey)) {
          buckets.set(monthKey, (buckets.get(monthKey) || 0) + 1);
        }
      }
      return Array.from(buckets.entries()).map(([k, count]) => ({
        label: `${k.slice(5, 7)}/${k.slice(2, 4)}`,
        leituras: count,
      }));
    }

    const buckets = new Map<string, number>();
    const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    let guard = 0;
    while (cursor <= endDay && guard < 366) {
      buckets.set(toDayKey(cursor), 0);
      cursor.setDate(cursor.getDate() + 1);
      guard++;
    }
    for (const ev of scanEvents) {
      if (buckets.has(ev.dayKey)) {
        buckets.set(ev.dayKey, (buckets.get(ev.dayKey) || 0) + 1);
      }
    }
    return Array.from(buckets.entries()).map(([k, count]) => ({
      label: `${k.slice(8, 10)}/${k.slice(5, 7)}`,
      leituras: count,
    }));
  }, [scanEvents, range, customStart, customEnd]);

  const topQrCodes = useMemo(
    () =>
      [...visibleQrs]
        .sort((a, b) => b.scanCount - a.scanCount)
        .slice(0, 5),
    [visibleQrs]
  );

  const latestQrCodes = useMemo(() => visibleQrs.slice(0, 5), [visibleQrs]);

  const kpiCards = [
    { label: 'Total de QR Codes', value: kpis.totalCreated, accent: 'text-[#0F1117] dark:text-white' },
    { label: 'QR Codes ativos', value: kpis.active, accent: 'text-emerald-700 dark:text-emerald-400' },
    { label: 'QR Codes desativados', value: kpis.disabled, accent: 'text-[#667085] dark:text-[#A1A7B8]' },
    { label: 'Total de leituras', value: kpis.totalScans, accent: 'text-[#1060F0]' },
    { label: 'Leituras hoje', value: kpis.scansToday, accent: 'text-[#6030D0] dark:text-[#9D7BFF]' },
    { label: 'Últimos 30 dias', value: kpis.scansLast30, accent: 'text-[#C000C0] dark:text-[#E56EE5]' },
    { label: 'Sem destino', value: kpis.withoutTarget, accent: 'text-amber-700 dark:text-amber-400' },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F1117] dark:text-white">
            Dashboard
          </h1>
          <p className="text-sm text-[#667085] dark:text-[#8E95A5] mt-1">
            Visão geral em tempo real dos seus QR Codes dinâmicos e leituras registradas no Firestore.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('create')}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <PlusCircle className="w-4 h-4" />
          Criar QR Code
        </button>
      </div>

      {/* 7 KPI Indicators */}
      <section aria-label="Indicadores principais" className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-7 gap-3">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className="p-4 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E]"
          >
            <p className="text-xs font-medium text-[#667085] dark:text-[#8E95A5] truncate">
              {card.label}
            </p>
            <p className={`text-2xl font-bold font-mono tabular-nums mt-2 ${card.accent}`}>
              {card.value.toLocaleString('pt-BR')}
            </p>
          </div>
        ))}
      </section>

      {/* Scans Per Day Chart */}
      <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
              Leituras por período
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#8E95A5] mt-0.5">
              Contabilização real proveniente dos acessos públicos aos endereços /q/slug.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-1 rounded-lg bg-[#F2F4F7] dark:bg-[#181A22] gap-0.5">
              {(
                [
                  { id: '7d', label: '7 dias' },
                  { id: '30d', label: '30 dias' },
                  { id: '90d', label: '90 dias' },
                  { id: '12m', label: '12 meses' },
                  { id: 'custom', label: 'Personalizado' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRange(tab.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    range === tab.id
                      ? 'bg-white dark:bg-[#23252E] text-[#0F1117] dark:text-white shadow-xs'
                      : 'text-[#667085] dark:text-[#8E95A5] hover:text-[#0F1117] dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {range === 'custom' && (
              <div className="flex items-center gap-2 text-xs">
                <input
                  type="date"
                  aria-label="Data inicial"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-[#0F1117] dark:text-white"
                />
                <span className="text-[#667085]">até</span>
                <input
                  type="date"
                  aria-label="Data final"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-[#0F1117] dark:text-white"
                />
              </div>
            )}
          </div>
        </div>

        {scanEvents.length === 0 ? (
          <div className="h-64 flex flex-col items-center justify-center text-center px-6 border border-dashed border-[#E4E7EC] dark:border-[#23252E] rounded-xl">
            <QrCode className="w-8 h-8 text-[#667085] dark:text-[#8E95A5] mb-3" />
            <p className="text-sm font-semibold text-[#0F1117] dark:text-white">
              Nenhuma leitura registrada ainda
            </p>
            <p className="text-xs text-[#667085] dark:text-[#8E95A5] max-w-md mt-1">
              Assim que seus QR Codes dinâmicos forem escaneados ou acessados pelo endereço
              permanente, o histórico diário aparecerá automaticamente aqui.
            </p>
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="brandScanFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1060F0" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#6030D0" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#667085' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#667085' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: '10px',
                    border: '1px solid #E4E7EC',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="leituras"
                  name="Leituras"
                  stroke="#1060F0"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#brandScanFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Secondary Panels Grid: Top Accessed + Latest Created */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Top Accessed QR Codes */}
        <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
              QR Codes mais acessados
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-medium text-[#1060F0] hover:underline inline-flex items-center gap-1"
            >
              Ver relatórios <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {topQrCodes.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-[#8E95A5] py-6 text-center">
              Crie seu primeiro QR Code dinâmico para acompanhar o desempenho de leituras.
            </p>
          ) : (
            <ul className="divide-y divide-[#EAECF0] dark:divide-[#23252E]">
              {topQrCodes.map((qr) => (
                <li key={qr.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onInspectQrStats(qr.id)}
                      className="text-sm font-medium text-[#0F1117] dark:text-white hover:text-[#1060F0] truncate block text-left"
                    >
                      {qr.name}
                    </button>
                    <p className="text-xs text-[#667085] dark:text-[#8E95A5] font-mono truncate">
                      /q/{qr.slug} · {qr.status === 'active' ? 'Ativo' : 'Desativado'}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-sm font-bold font-mono tabular-nums text-[#0F1117] dark:text-white">
                      {qr.scanCount.toLocaleString('pt-BR')}
                    </span>
                    <span className="block text-[11px] text-[#667085] dark:text-[#8E95A5]">
                      leituras
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Latest Created QR Codes */}
        <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
              Últimos QR Codes criados
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('qrcodes')}
              className="text-xs font-medium text-[#1060F0] hover:underline inline-flex items-center gap-1"
            >
              Ver todos <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {latestQrCodes.length === 0 ? (
            <div className="py-6 text-center space-y-3">
              <p className="text-xs text-[#667085] dark:text-[#8E95A5]">
                Você ainda não cadastrou nenhum QR Code dinâmico.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('create')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE]"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                Criar primeiro QR Code
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-[#EAECF0] dark:divide-[#23252E]">
              {latestQrCodes.map((qr) => (
                <li key={qr.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#0F1117] dark:text-white truncate">
                      {qr.name}
                    </p>
                    <p className="text-xs text-[#667085] dark:text-[#8E95A5] truncate">
                      <span className="font-mono">/q/{qr.slug}</span> ·{' '}
                      {getVercelQrDestination(qr.slug) || 'Não cadastrado no vercel.json'}
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-[#667085] dark:text-[#8E95A5] shrink-0">
                    {formatDateTimeBr(qr.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Bottom Panels: Destination Change History + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#6030D0]" />
            <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
              Histórico de alterações de destino
            </h2>
          </div>

          {redirectHistory.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-[#8E95A5] py-6 text-center">
              Nenhuma alteração de link registrada até o momento. Todas as mudanças de destino
              ficarão auditadas aqui.
            </p>
          ) : (
            <ul className="divide-y divide-[#EAECF0] dark:divide-[#23252E]">
              {redirectHistory.slice(0, 6).map((item) => (
                <li key={item.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-[#0F1117] dark:text-white truncate">
                      {item.qrName}{' '}
                      <span className="font-mono text-xs text-[#667085]">(/q/{item.slug})</span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[#667085] shrink-0">
                      {formatDateTimeBr(item.changedAt)}
                    </span>
                  </div>
                  <p className="text-xs text-[#667085] dark:text-[#8E95A5] truncate">
                    De: {item.previousUrl || '(sem destino)'}
                  </p>
                  <p className="text-xs text-[#1060F0] truncate inline-flex items-center gap-1 max-w-full">
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">Para: {item.newUrl || '(sem destino)'}</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#C000C0]" />
            <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
              Atividades recentes
            </h2>
          </div>

          {activityLogs.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-[#8E95A5] py-6 text-center">
              Nenhuma atividade administrativa registrada ainda.
            </p>
          ) : (
            <ul className="divide-y divide-[#EAECF0] dark:divide-[#23252E]">
              {activityLogs.slice(0, 6).map((log) => (
                <li key={log.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#0F1117] dark:text-white">
                      {log.action}{' '}
                      <span className="font-normal text-[#667085] dark:text-[#8E95A5]">
                        · {log.entityName}
                      </span>
                    </p>
                    <p className="text-xs text-[#667085] dark:text-[#8E95A5] truncate mt-0.5">
                      {log.details}
                    </p>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-[#667085] shrink-0">
                    {formatDateTimeBr(log.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
