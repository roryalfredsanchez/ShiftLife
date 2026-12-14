import React from 'react';
import { Users } from 'lucide-react';

interface SharedBadgeProps {
  label?: string;
}

/**
 * Quiet, consistent "Shared" marker shown on items visible to a linked partner.
 */
export const SharedBadge: React.FC<SharedBadgeProps> = ({ label = 'Shared' }) => (
  <span className="inline-flex items-center gap-1 rounded-md border border-teal-500/30 bg-teal-500/10 px-1.5 py-0.5 text-[11px] font-medium leading-none text-teal-700 dark:text-teal-300 whitespace-nowrap shrink-0">
    <Users className="w-2.5 h-2.5 shrink-0" strokeWidth={2.2} />
    <span>{label}</span>
  </span>
);
