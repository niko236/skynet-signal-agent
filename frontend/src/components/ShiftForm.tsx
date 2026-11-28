import {useEffect, useState} from "react";

import {Plus} from "@gravity-ui/icons";
import {Button, Checkbox, CheckboxGroup, ComboBox, Input, Label, ListBox, Modal, TextField, toast} from "@heroui/react";

import type {Location, NamedRef} from "../api/types";
import {api, type ShiftInput} from "../api/client";

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* ───────────── Добавить менеджера ───────────── */

/** Строка «Имя + Добавить»: создаёт менеджера и отдаёт его наверх. Своя: нужна прямо внутри формы. */
export function AddManagerInline({onAdded, autoFocus = false}: {onAdded: (m: NamedRef) => void; autoFocus?: boolean}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (name.trim().length < 2) return;
    setBusy(true);
    try {
      const m = await api.createManager(name.trim());
      onAdded(m);
      setName("");
      toast.success(`Менеджер «${m.name}» добавлен`);
    } catch (e) {
      toast.danger("Не удалось добавить менеджера", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-end gap-2">
      <TextField
        autoFocus={autoFocus}
        className="flex-1"
        value={name}
        onChange={setName}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void add();
          }
        }}
      >
        <Label className="sr-only">Имя нового менеджера</Label>
        <Input placeholder="Имя и фамилия нового менеджера" />
      </TextField>
      <Button isDisabled={name.trim().length < 2} isPending={busy} variant="secondary" onPress={add}>
        <Plus className="size-4" />
        Добавить менеджера
      </Button>
    </div>
  );
}

export function AddManagerModal({isOpen, onClose, onAdded}: {isOpen: boolean; onClose: () => void; onAdded: (m: NamedRef) => void}) {
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(o) => !o && onClose()}>
      <Modal.Container size="md">
        <Modal.Dialog aria-label="Новый менеджер">
          <Modal.Header>
            <Modal.Heading className="text-base font-medium">Новый менеджер</Modal.Heading>
          </Modal.Header>
          <Modal.Body className="flex flex-col gap-3">
            <p className="text-muted text-sm">После добавления менеджера можно выбрать на странице записи и при создании выезда.</p>
            <AddManagerInline
              autoFocus
              onAdded={(m) => {
                onAdded(m);
                onClose();
              }}
            />
          </Modal.Body>
          <Modal.Footer className="flex justify-end">
            <Button variant="tertiary" onPress={onClose}>
              Закрыть
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

/* ───────────── Форма выезда ───────────── */

export interface ShiftFormValue extends ShiftInput {}

/** Поля выезда: СНТ из списка или новое название, район, дата, менеджеры. */
export function ShiftFields({
  value,
  onChange,
  showManagers = true,
}: {
  value: ShiftFormValue;
  onChange: (v: ShiftFormValue) => void;
  showManagers?: boolean;
}) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [managers, setManagers] = useState<NamedRef[]>([]);

  useEffect(() => {
    api.locations().then(setLocations).catch(() => setLocations([]));
    if (showManagers) api.managers().then((m) => setManagers(m.map(({id, name}) => ({id, name})))).catch(() => setManagers([]));
  }, [showManagers]);

  const set = (patch: Partial<ShiftFormValue>) => onChange({...value, ...patch});

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <ComboBox
          allowsCustomValue
          inputValue={value.location_name}
          menuTrigger="focus"
          onInputChange={(text) => {
            const known = locations.find((l) => l.name === text);
            set({location_name: text, ...(known?.district ? {district: known.district} : {})});
          }}
        >
          <Label>СНТ или посёлок</Label>
          <ComboBox.InputGroup>
            <Input placeholder="Выберите из списка или впишите новое" />
            <ComboBox.Trigger />
          </ComboBox.InputGroup>
          <ComboBox.Popover>
            <ListBox>
              {locations.map((l) => (
                <ListBox.Item key={l.id} id={l.name} textValue={l.name}>
                  <div className="flex flex-col">
                    <span>{l.name}</span>
                    <span className="text-muted text-xs">
                      {l.district || "район не указан"} · выездов: {l.shifts}
                    </span>
                  </div>
                </ListBox.Item>
              ))}
            </ListBox>
          </ComboBox.Popover>
        </ComboBox>
        <TextField value={value.district ?? ""} onChange={(v) => set({district: v})}>
          <Label>Район</Label>
          <Input placeholder="Например, Всеволожский район" />
        </TextField>
        <TextField value={value.date} onChange={(v) => set({date: v})}>
          <Label>Дата выезда</Label>
          <Input type="date" />
        </TextField>
      </div>

      {showManagers ? (
        <div className="flex flex-col gap-2">
          <CheckboxGroup
            value={value.manager_ids.map(String)}
            onChange={(ids) => set({manager_ids: ids.map(Number)})}
          >
            <Label>Менеджеры на выезде</Label>
            <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
              {managers.map((m) => (
                <Checkbox key={m.id} value={String(m.id)}>
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <span className="text-sm">{m.name}</span>
                  </Checkbox.Content>
                </Checkbox>
              ))}
            </div>
          </CheckboxGroup>
          <AddManagerInline
            onAdded={(m) => {
              setManagers((list) => [...list, m]);
              set({manager_ids: [...value.manager_ids, m.id]});
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

export function emptyShift(): ShiftFormValue {
  return {location_name: "", district: "", date: todayIso(), manager_ids: []};
}

export function ShiftFormModal({
  isOpen,
  onClose,
  onCreated,
}: {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (shift: {id: number}) => void;
}) {
  const [value, setValue] = useState<ShiftFormValue>(emptyShift);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isOpen) setValue(emptyShift());
  }, [isOpen]);

  const ready = value.location_name.trim().length > 1 && /^\d{4}-\d{2}-\d{2}$/.test(value.date);

  const save = async () => {
    setBusy(true);
    try {
      const s = await api.createShift({...value, location_name: value.location_name.trim()});
      toast.success("Выезд создан", {description: "Добавьте в него запись разговоров"});
      onCreated(s);
      onClose();
    } catch (e) {
      toast.danger("Не удалось создать выезд", {description: e instanceof Error ? e.message : undefined});
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(o) => !o && onClose()}>
      <Modal.Container size="lg">
        <Modal.Dialog aria-label="Новый выезд">
          <Modal.Header>
            <Modal.Heading className="text-base font-medium">Новый выезд</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <ShiftFields value={value} onChange={setValue} />
            <p className="text-muted mt-3 text-xs">Если выезд с этим СНТ и датой уже есть, откроется он — дубликат не создастся.</p>
          </Modal.Body>
          <Modal.Footer className="flex justify-end gap-2">
            <Button variant="tertiary" onPress={onClose}>
              Отмена
            </Button>
            <Button isDisabled={!ready} isPending={busy} onPress={save}>
              Создать выезд
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
