# Пакет пользовательского пилота

Статус проведения **BLOCKED** до приёмки изолированного стенда и подтверждения равноценных действий в A/B. Набор участников — последующий согласованный шаг.

1. [Протокол и критерии](protocol.md) · [Карточки X/Y](scenarios-a-b.md)
2. [Скрипт модератора](moderator-guide.md) · [Инструкция участника](participant-instructions.md) · [Согласие](consent.md)
3. [Raw NASA-TLX](nasa-tlx-questionnaire.md) · [Вопросы для Яндекс Форм](yandex-forms-questions.md)
4. [Словарь CSV](data-dictionary.md) · [Пустые шаблоны](templates/)

Запуск из корня проекта в PowerShell.

```powershell
$py = 'data/experiments/.venv/Scripts/python.exe'
$d = 'qa/research/user_study'
& $py -B "$d/analyzer.py" --allocation
& $py -B -m unittest discover -s "$d/tests" -v
& $py -B "$d/analyzer.py" --input "$d/templates" --origin real_observations --run-id pilot-empty-new
& $py -B "$d/analyzer.py" --input "$d/fixtures/synthetic_fixture" --origin synthetic_fixture --run-id tool-check-new
```

Отдельные директории по происхождению, существующий ID защищён от перезаписи. Пустой пример — единственный заранее подготовленный результат в real_observations. Реальные CSV собирать в закрытом каталоге вне Git и передавать его через --input. Результаты реального пилота игнорируются Git по умолчанию. До вывода отчёта проверяется происхождение и направление Performance. Открытые ответы остаются во входном файле для ручного кодирования.
