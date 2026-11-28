import {Button} from "@heroui/react";
import {useNavigate} from "react-router-dom";

import {PageContainer, PageHeader} from "../components/ui";

export function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <PageContainer>
      <PageHeader
        actions={
          <Button size="sm" variant="secondary" onPress={() => navigate("/")}>
            Открыть дашборд
          </Button>
        }
        description="Возможно, ссылка устарела."
        title="Такой страницы нет"
      />
    </PageContainer>
  );
}
