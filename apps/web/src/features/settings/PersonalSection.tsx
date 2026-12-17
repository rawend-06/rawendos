import { CalendarDays, MoonStar } from 'lucide-react';
import { Deck } from '@/components/layout/Deck';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { AgendaSettingsForm } from '@/features/agenda/AgendaSettings';
import { useCalendars } from '@/features/personal/queries';
import { TomorrowSettingsForm } from '@/features/tomorrow/TomorrowPage';

/** Instellingen voor agenda, werkdiensten en het avondoverzicht. */
export function PersonalSection() {
  const calendars = useCalendars();
  return (
    <Deck className="grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] grid-rows-1" labels={['Agenda', 'Klaarleggen']}>
      <Card>
        <CardHeader icon={<CalendarDays />} tone="blue" title="Agenda" description="Standaardagenda, weergave, week en werkdiensten." />
        <CardBody>
          <AgendaSettingsForm calendars={calendars.data ?? []} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader icon={<MoonStar />} tone="violet" title="Morgen klaarleggen" description="Avondmelding en vertrektijd." />
        <CardBody>
          <TomorrowSettingsForm />
        </CardBody>
      </Card>
    </Deck>
  );
}
