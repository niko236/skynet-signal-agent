import {Segment} from "@heroui-pro/react";
import {useNavigate} from "react-router-dom";

/** «Якоря» — регламент и прайс, на которые опирается каждый вывод. Переключатель между двумя страницами. */
export function AnchorsTabs({current}: {current: "regulation" | "price"}) {
  const navigate = useNavigate();
  return (
    <div className="flex flex-col gap-2">
      <Segment aria-label="Якоря" selectedKey={current} onSelectionChange={(k) => navigate(k === "price" ? "/price" : "/regulation")}>
        <Segment.Item id="regulation">Регламент</Segment.Item>
        <Segment.Item id="price">Прайс</Segment.Item>
      </Segment>
      <p className="text-muted max-w-3xl text-sm">
        Якоря — то, с чем сверяется каждый разговор: регламент задаёт списки итогов, причин, ошибок и чек-лист, прайс — верные цены с сайта SkyNet.
      </p>
    </div>
  );
}
