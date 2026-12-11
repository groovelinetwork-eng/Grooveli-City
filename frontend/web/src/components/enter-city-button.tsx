'use client';

import type { ReactNode } from 'react';
import type { DistrictId } from '@grooveli/frontend-domain';
import { useCityHref } from '@/lib/city-link';

export function EnterCityButton({
  district,
  organizationId,
  label = 'Enter the city',
  className = 'btn',
  icon = '🏙️ ',
  trailing = null,
}: {
  district?: DistrictId;
  organizationId?: string;
  label?: string;
  className?: string;
  /** Leading decoration; the default emoji keeps existing buttons unchanged. */
  icon?: ReactNode;
  trailing?: ReactNode;
}) {
  const href = useCityHref({ district, organizationId });
  return (
    <a className={className} href={href}>
      {icon}
      {label}
      {trailing}
    </a>
  );
}
