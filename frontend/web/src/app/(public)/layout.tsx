import { SiteFooter, SiteHeader } from '@/components/shell/site-chrome';
import { IntegrationRouteGate } from '@/components/integration/states';

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main id="main" className="site-main">
        <IntegrationRouteGate>{children}</IntegrationRouteGate>
      </main>
      <SiteFooter />
    </>
  );
}
