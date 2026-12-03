import { InfoNotice, MockNotice } from '@/components/ui/primitives';
import { config } from '@/lib/config';

/** Mandatory disclaimer on every payroll surface. */
export function PayrollDisclaimer() {
  if (config.dataMode === 'api') {
    return (
      <InfoNotice>
        <strong>Payroll previews only.</strong> Figures are calculated by Grooveli from your compensation records and pay components. Nothing here pays
        anyone, creates a bank file, or files tax or pension returns, and an approved preview is not a payment.
      </InfoNotice>
    );
  }
  return (
    <MockNotice title="Payroll preview only">
      Figures are synthetic and the tax/pension arithmetic is illustrative — not compliant with any jurisdiction (an open decision). Nothing here
      processes pay, moves money, issues official payslips or files statutory returns. Real payroll requires approved backend services.
    </MockNotice>
  );
}
