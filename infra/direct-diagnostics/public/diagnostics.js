const button = document.querySelector("#run");
const summary = document.querySelector("#summary");
const checkedAt = document.querySelector("#checked-at");
const rows = [...document.querySelectorAll("tr[data-path]")];
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium",
  timeStyle: "long",
});

function show(row, values, result = "") {
  row.dataset.result = result;
  values.forEach((value, index) => {
    row.cells[index + 1].textContent = value;
  });
}

function check(row) {
  const expected = Number(row.dataset.bytes);
  const started = performance.now();

  return new Promise(resolve => {
    const request = new XMLHttpRequest();
    let status = "—";
    let bytes = 0;
    function finish(message, ok = false) {
      show(row, [status, Math.round(performance.now() - started), bytes, message], ok ? "ok" : "error");
      resolve(ok);
    }

    request.open("GET", row.dataset.path);
    request.responseType = "arraybuffer";
    request.timeout = 12000;
    request.setRequestHeader("Cache-Control", "no-cache");
    request.onreadystatechange = () => {
      if (request.status) status = request.status;
    };
    request.onprogress = event => {
      bytes = event.loaded;
      if (bytes > expected) request.abort();
    };
    request.onabort = () => finish(`Получено больше ${expected} байт`);
    request.ontimeout = () => finish("Превышено время ожидания");
    request.onerror = () => finish("Ошибка соединения");
    request.onload = () => {
      bytes = request.response?.byteLength ?? 0;
      if (status !== 200) finish(`HTTP ${status}`);
      else if (bytes !== expected) finish(`Ожидалось ${expected} байт`);
      else finish("Получено полностью", true);
    };
    request.send();
  });
}

rows.forEach(row => show(row, ["—", "—", "—", "Ожидает проверки"]));
button.disabled = false;
button.addEventListener("click", async () => {
  button.disabled = true;
  checkedAt.dateTime = new Date().toISOString();
  checkedAt.textContent = dateFormat.format(new Date(checkedAt.dateTime));
  rows.forEach(row => show(row, ["—", "—", "—", "Ожидает проверки"]));
  summary.textContent = "Проверяем соединение…";
  try {
    const [health, ...resources] = rows;
    const connected = await check(health);
    summary.textContent = connected ? "HTTPS-соединение установлено" : "Проверка соединения завершилась ошибкой";
    let completed = 0;
    for (const resource of resources) {
      if (await check(resource)) completed += 1;
    }
    summary.textContent += `. Полностью загружено ${completed} из ${resources.length} файлов.`;
  } finally {
    button.disabled = false;
  }
});
