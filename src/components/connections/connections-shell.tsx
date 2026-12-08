'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SettingsPanelHead } from '@/components/settings/settings-panel-head';
import { TemplateManager } from '@/components/settings/template-manager';
import { UnofficialSessionPanel } from '@/components/settings/unofficial-session-panel';
import { WhatsAppConfig } from '@/components/settings/whatsapp-config';
import {
  connectionHref,
  parseConnectionLocation,
  type ConnectionChannel,
  type ConnectionHealth,
  type ConnectionSub,
} from '@/lib/whatsapp/connection-health';
import { cn } from '@/lib/utils';

const DOT: Record<ConnectionHealth, string> = {
  ok: 'bg-emerald-500',
  warning: 'bg-amber-500',
  down: 'bg-red-500',
  off: 'bg-muted-foreground/40',
  unknown: 'animate-pulse bg-muted-foreground/40',
};

function HealthDot({ health }: { health: ConnectionHealth }) {
  const t = useTranslations('Connections.health');
  return (
    <>
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DOT[health])} />
      <span className="sr-only">{t(health)}</span>
    </>
  );
}

/**
 * Conexões: one tab per way of talking to the customer. The tab lives in
 * the URL (`?aba=`, `?sub=`) so links open in the right place.
 *
 * Both channel panels stay mounted: each one loads its own status, and
 * the dots on the tabs need both even when only one is on screen.
 */
export function ConnectionsShell() {
  const t = useTranslations('Connections');
  const router = useRouter();
  const { channel, sub } = parseConnectionLocation(useSearchParams());
  const [official, setOfficial] = useState<ConnectionHealth>('unknown');
  const [unofficial, setUnofficial] = useState<ConnectionHealth>('unknown');

  const go = (nextChannel: ConnectionChannel, nextSub: ConnectionSub = 'conexao') => {
    router.replace(connectionHref({ channel: nextChannel, sub: nextSub }), { scroll: false });
  };

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />

      <Tabs value={channel} onValueChange={(v) => go(v as ConnectionChannel)} className="gap-5">
        <TabsList>
          <TabsTrigger value="oficial" className="px-3">
            <HealthDot health={official} />
            {t('official')}
          </TabsTrigger>
          <TabsTrigger value="nao-oficial" className="px-3">
            <HealthDot health={unofficial} />
            {t('unofficial')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="oficial" keepMounted>
          <Tabs value={sub} onValueChange={(v) => go('oficial', v as ConnectionSub)} className="gap-5">
            <TabsList variant="line">
              <TabsTrigger value="conexao" className="px-3">
                {t('connection')}
              </TabsTrigger>
              <TabsTrigger value="modelos" className="px-3">
                {t('templates')}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="conexao" keepMounted>
              <WhatsAppConfig onHealthChange={setOfficial} />
            </TabsContent>
            <TabsContent value="modelos">
              <TemplateManager />
            </TabsContent>
          </Tabs>
        </TabsContent>

        <TabsContent value="nao-oficial" keepMounted>
          <UnofficialSessionPanel
            active={channel === 'nao-oficial'}
            // Only say "connect the official API first" once we know it is down.
            officialConnected={official !== 'down'}
            onHealthChange={setUnofficial}
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}
