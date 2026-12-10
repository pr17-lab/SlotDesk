import { useEffect, useState } from 'react';
import { lookupPatient, type PatientLookup } from '../api';
import { phoneIsComplete, phoneKey } from '../phone';

// How long the typing has to stop before the number is looked up.
export const WARNING_DELAY_MS = 500;

// What the desk knows about the number being typed, or null. It looks up once
// the number is complete and typing has stopped, and every failure is silent:
// a new number (404), a limit (429), a lost connection. It never blocks the
// booking. The answer is kept with its number, so an answer for an earlier
// number can never show for the one now in the box.
export function usePatientWarning(
  orgId: string,
  typedPhone: string,
): PatientLookup | null {
  const key = phoneIsComplete(typedPhone) ? phoneKey(typedPhone) : null;
  const [found, setFound] = useState<{
    key: string;
    patient: PatientLookup;
  } | null>(null);

  useEffect(() => {
    if (key === null) return;
    let stale = false;
    const timer = setTimeout(() => {
      lookupPatient(orgId, key).then(
        (patient) => {
          if (!stale && patient) setFound({ key, patient });
        },
        () => {},
      );
    }, WARNING_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [orgId, key]);

  return key !== null && found?.key === key ? found.patient : null;
}

// "This number has booked before as Asha Rao · 3 visits, 1 no-show". Visits
// are the bookings marked Done. Nothing is said about counts that are zero.
export function warningText(patient: PatientLookup): string {
  const stats = [
    patient.done > 0 &&
      `${patient.done} ${patient.done === 1 ? 'visit' : 'visits'}`,
    patient.noShow > 0 &&
      `${patient.noShow} ${patient.noShow === 1 ? 'no-show' : 'no-shows'}`,
  ].filter(Boolean);
  const names = patient.names.join(', ');
  return (
    `This number has booked before as ${names}` +
    (stats.length > 0 ? ` · ${stats.join(', ')}` : '')
  );
}

// The note under the phone field. The live region is always on the page, so
// a screen reader announces the note when it appears.
export function PatientWarning({ patient }: { patient: PatientLookup | null }) {
  return (
    <div aria-live="polite">
      {patient && (
        <p className="border-border bg-background mt-2 rounded-lg border px-3 py-2 text-sm">
          {warningText(patient)}
        </p>
      )}
    </div>
  );
}
