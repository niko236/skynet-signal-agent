import {Calendar as CalendarIcon} from "@gravity-ui/icons";
import {parseDate} from "@internationalized/date";
import {Button, Calendar, Popover} from "@heroui/react";
import {useState} from "react";
import {I18nProvider} from "heroui-i18n";

/**
 * Кнопка с подписью периода; по нажатию — календарь из дизайн-системы (HeroUI) во всплывающем окне.
 * Дни, в которые были выезды, отмечены точкой.
 */
export function DatePickerButton({date, label, days, onPick}: {
  date: string | null;
  label: string;
  days?: string[] | null;
  onPick: (iso: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const marked = new Set(days ?? []);
  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <Button aria-label="Выбрать дату" className="min-w-[220px] justify-center text-base font-medium tabular-nums" isDisabled={!date} variant="tertiary">
        <CalendarIcon className="text-muted size-4" />
        {label}
      </Button>
      <Popover.Content className="w-auto" placement="bottom">
        <Popover.Dialog className="p-3">
          <I18nProvider locale="ru-RU">
            <Calendar
              aria-label="Дата"
              value={date ? parseDate(date) : null}
              onChange={(d) => {
                onPick(d.toString());
                setOpen(false);
              }}
            >
              <Calendar.Header>
                <Calendar.Heading />
                <Calendar.NavButton slot="previous" />
                <Calendar.NavButton slot="next" />
              </Calendar.Header>
              <Calendar.Grid>
                <Calendar.GridHeader>{(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}</Calendar.GridHeader>
                <Calendar.GridBody>
                  {(d) => (
                    <Calendar.Cell date={d}>
                      {({formattedDate}) => (
                        <>
                          {formattedDate}
                          {marked.has(d.toString()) ? <Calendar.CellIndicator /> : null}
                        </>
                      )}
                    </Calendar.Cell>
                  )}
                </Calendar.GridBody>
              </Calendar.Grid>
            </Calendar>
          </I18nProvider>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
