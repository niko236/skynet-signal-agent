"""Вызов модели (OpenAI-совместимый /chat/completions): строгий JSON, проверка схемы, одна повторная попытка."""
import json, re, time, datetime, os, subprocess, tempfile, threading
import httpx, jsonschema
from . import config, db


class LLMError(Exception):
    pass


def _log(purpose, model, ok, ms, tin=0, tout=0, err=None, cost=0):
    try:
        db.ex("INSERT INTO llm_calls(ts,purpose,model,ok,ms,tokens_in,tokens_out,error,cost_rub) VALUES(?,?,?,?,?,?,?,?,?)",
              (datetime.datetime.now().isoformat(timespec="seconds"), purpose, model, int(ok), ms, tin, tout, err, cost or 0))
    except Exception:
        pass


_CLI_SEM = threading.Semaphore(3)   # не больше трёх процессов claude одновременно (мало памяти)


def _chat_cli(messages, purpose):
    """Провайдер claude-cli: `claude -p` по подписке, без инструментов и настроек, из пустой временной папки."""
    model = os.environ.get("CLAUDE_CLI_MODEL", "sonnet")
    exe = os.environ.get("CLAUDE_CLI", os.path.expanduser("~/.npm-global/bin/claude"))
    system = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
    rest = [m for m in messages if m["role"] != "system"]
    if len(rest) == 1:
        prompt = rest[0]["content"]
    else:
        prompt = "\n\n".join(("[Твой прошлый ответ]\n" if m["role"] == "assistant" else "") + m["content"] for m in rest)
    cwd = os.path.join(tempfile.gettempdir(), "skynet-cli-empty")
    os.makedirs(cwd, exist_ok=True)
    cmd = [exe, "-p", "--model", model, "--output-format", "json", "--tools", "", "--strict-mcp-config",
           "--mcp-config", '{"mcpServers":{}}', "--setting-sources", "", "--max-turns", "2"]
    if system:
        cmd += ["--system-prompt", system]
    env = dict(os.environ)
    env.pop("CLAUDECODE", None)
    t0 = time.time()
    with _CLI_SEM:
        try:
            r = subprocess.run(cmd, input=prompt, capture_output=True, text=True, cwd=cwd, env=env,
                               timeout=int(os.environ.get("CLAUDE_CLI_TIMEOUT", "420")))
        except subprocess.TimeoutExpired:
            _log(purpose, "cli:" + model, False, int((time.time() - t0) * 1000), err="timeout")
            raise LLMError("Модель не ответила за отведённое время")
    ms = int((time.time() - t0) * 1000)
    try:
        out = json.loads(r.stdout)
        if isinstance(out, list):
            out = out[-1]
    except Exception:
        _log(purpose, "cli:" + model, False, ms, err=f"rc={r.returncode} {r.stderr[-150:]}")
        raise LLMError("Не удалось получить ответ от модели (claude): " + (r.stderr[-200:] or "пустой ответ"))
    if r.returncode != 0 or out.get("is_error") or not out.get("result"):
        _log(purpose, "cli:" + model, False, ms, err=str(out.get("result"))[:150])
        raise LLMError("Модель вернула ошибку: " + str(out.get("result"))[:200])
    u = out.get("usage") or {}
    _log(purpose, "cli:" + model, True, ms, (u.get("input_tokens") or 0) + (u.get("cache_creation_input_tokens") or 0) + (u.get("cache_read_input_tokens") or 0), u.get("output_tokens", 0))
    return out["result"]


def provider():
    return os.environ.get("LLM_PROVIDER", "openai")


def spent_today():
    r = db.q1("SELECT COALESCE(SUM(cost_rub),0) s FROM llm_calls WHERE substr(ts,1,10)=date('now','localtime')")
    return float(r["s"] or 0)


def check_budget():
    """Дневной предел расхода на модель: защита кошелька, когда кабинет открыт по ссылке без пароля."""
    limit = float(os.environ.get("DAILY_BUDGET_RUB", "0") or 0)
    if limit and spent_today() >= limit:
        raise LLMError(f"Дневной предел расхода на ИИ ({limit:.0f} ₽) исчерпан. Разбор продолжится завтра или после увеличения предела.")


def chat(messages, model=None, purpose="chat", max_tokens=8000, temperature=0.2, json_mode=False):
    check_budget()
    if provider() == "claude-cli":
        return _chat_cli(messages, purpose)
    model = model or config.LLM_MODEL()
    key = config.LLM_API_KEY()
    if not key or not model:
        raise LLMError("Не задан ключ или модель ИИ: заполните LLM_API_KEY и LLM_MODEL в файле .env")
    t0 = time.time()
    last = None
    for attempt in range(3):
        try:
            r = httpx.post(config.LLM_BASE_URL().rstrip("/") + "/chat/completions", timeout=420,
                           headers={"Authorization": f"Bearer {key}"},
                           json={"model": model, "messages": messages, "max_tokens": max_tokens, "temperature": temperature,
                                 **({"response_format": {"type": "json_object"}} if json_mode else {}),
                                 **({"reasoning": {"effort": os.environ["LLM_REASONING"]}} if os.environ.get("LLM_REASONING") else {})})
            if r.status_code in (429, 500, 502, 503, 504):
                last = f"HTTP {r.status_code}"
                _log(purpose, model, False, int((time.time() - t0) * 1000), err=last)
                time.sleep(4 * (attempt + 1))
                continue
            if r.status_code == 402:
                _log(purpose, model, False, int((time.time() - t0) * 1000), err="HTTP 402")
                raise LLMError("На счёте ИИ-провайдера не хватает средств: пополните баланс OpenRouter или поменяйте LLM_BASE_URL и LLM_API_KEY в .env")
            if r.status_code >= 400:
                _log(purpose, model, False, int((time.time() - t0) * 1000), err=f"HTTP {r.status_code}")
                raise LLMError(f"Модель вернула ошибку {r.status_code}")
            d = r.json()
            text = d["choices"][0]["message"]["content"] or ""
            u = d.get("usage") or {}
            _log(purpose, model, True, int((time.time() - t0) * 1000), u.get("prompt_tokens", 0), u.get("completion_tokens", 0), cost=u.get("cost_rub") or u.get("cost"))
            return text
        except httpx.HTTPError as e:
            last = type(e).__name__
            _log(purpose, model, False, int((time.time() - t0) * 1000), err=last)
            time.sleep(3)
    raise LLMError(f"Модель не ответила ({last})")


def extract_json(text):
    t = text.strip()
    m = re.search(r"```(?:json)?\s*(.*?)```", t, re.S)
    if m:
        t = m.group(1).strip()
    a, b = t.find("{"), t.rfind("}")
    if a < 0 or b < a:
        raise ValueError("в ответе нет JSON")
    return json.loads(t[a:b + 1])


def chat_json(system, user, schema, model=None, purpose="json", max_tokens=8000, validator=None, soft=False):
    """Строгий JSON по схеме. Невалидный ответ → одна повторная попытка с описанием ошибки."""
    msgs = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    err = None
    soft_obj = None
    for attempt in range(2):
        text = chat(msgs, model=model, purpose=purpose, max_tokens=max_tokens, json_mode=True)
        try:
            obj = extract_json(text)
            jsonschema.validate(obj, schema)
            soft_obj = obj
            if validator:
                validator(obj)
            return obj
        except Exception as e:
            err = str(e)[:400]
            msgs = msgs + [{"role": "assistant", "content": text[:6000]},
                           {"role": "user", "content": f"Ответ не прошёл проверку: {err}\nВерни исправленный JSON целиком, без пояснений."}]
    if soft and soft_obj is not None:
        return soft_obj   # схема верна, но смысловая проверка не прошла: вызывающий чинит сам
    raise LLMError(f"Модель дважды вернула неверный JSON: {err}")
