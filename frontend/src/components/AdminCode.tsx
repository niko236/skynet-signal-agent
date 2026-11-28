import {useEffect, useRef, useState} from "react";

import {Button, Input, Label, Modal, TextField} from "@heroui/react";

import {setAdminPrompt} from "../api/client";

/**
 * Окно «Код администратора». Подключается один раз в корне приложения;
 * api.ts вызывает его сам, когда действие требует X-Admin-Code или сервер ответил 403.
 */
export function AdminCodeProvider() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const [code, setCode] = useState("");
  const resolver = useRef<((v: string | null) => void) | null>(null);

  useEffect(() => {
    setAdminPrompt(
      (msg) =>
        new Promise((resolve) => {
          resolver.current = resolve;
          setMessage(msg);
          setCode("");
          setOpen(true);
        }),
    );
    return () => setAdminPrompt(null);
  }, []);

  const finish = (value: string | null) => {
    resolver.current?.(value);
    resolver.current = null;
    setOpen(false);
  };

  return (
    <Modal.Backdrop isOpen={open} onOpenChange={(o) => !o && finish(null)}>
      <Modal.Container size="sm">
        <Modal.Dialog aria-label="Код администратора">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (code.trim()) finish(code.trim());
            }}
          >
            <Modal.Header>
              <Modal.Heading className="text-base font-medium">Код администратора</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-3">
              <p className="text-muted text-sm">
                Кабинет открыт по ссылке, поэтому изменение настроек и удаление требуют код. Он хранится в этой вкладке до её закрытия.
              </p>
              {message ? <p className="text-danger text-sm">{message}</p> : null}
              <TextField autoFocus value={code} onChange={setCode}>
                <Label>Код</Label>
                <Input autoComplete="off" type="password" />
              </TextField>
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2">
              <Button variant="tertiary" onPress={() => finish(null)}>
                Отмена
              </Button>
              <Button isDisabled={!code.trim()} type="submit">
                Подтвердить
              </Button>
            </Modal.Footer>
          </form>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
