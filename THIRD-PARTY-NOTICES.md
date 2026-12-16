# Сторонние компоненты в составе QuickTabs

QuickTabs содержит код и файлы сторонних авторов. Все они распространяются на условиях, разрешающих включение в приложение;
эти условия требуют сохранить указание авторства и текст лицензии, поэтому они перечислены здесь.

| Компонент | Версия | Лицензия | Где используется |
|---|---|---|---|
| React | 19.3.1 | MIT | интерфейс; вшит в `dist/assets/*.js` при сборке |
| React DOM | 19.3.1 | MIT | интерфейс; вшит в `dist/assets/*.js` при сборке |
| Inter (`@fontsource-variable/inter`) | 5.3.0 | SIL Open Font License 1.1 | шрифт интерфейса, файлы `dist/assets/inter-*.woff2` |
| Electron | 45.5.0 | MIT | оболочка приложения (включает Chromium и Node.js со своими лицензиями) |

Полные тексты лицензий лежат в пакетах: `node_modules/react/LICENSE`, `node_modules/react-dom/LICENSE`,
`node_modules/@fontsource-variable/inter/LICENSE`. Установщик, собранный `electron-builder`, добавляет рядом с программой
`LICENSE.electron.txt` и `LICENSES.chromium.html` с лицензиями Electron и Chromium.

Инструменты сборки (Vite, esbuild, TypeScript, tsx, electron-builder и их зависимости) в программу не попадают.
По `package-lock.json` (384 пакета) преобладают MIT (278), ISC (35), Apache-2.0 (28); 12 пакетов `lightningcss` под MPL-2.0 нужны только
при сборке интерфейса и в программу не входят.

Лицензия самого проекта в `package.json` не указана: пока права на код остаются за автором.
