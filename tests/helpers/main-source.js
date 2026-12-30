/**
 * Source for the isolated main-process VM fixtures. They supply collaborators as
 * globals and select functions or handlers between markers, sometimes across
 * controllers. Read each factory's statements where main registers it. Bind
 * runtime properties to those same fixture globals, leaving locals untouched.
 */
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const statements = parse(source).program.body;
const parts = [];
let offset = 0;
for (let index = 0; index < statements.length; index++) {
  const statement = statements[index];
  const init = statement.declarations?.[0]?.init;
  if (init?.callee?.name !== 'require') continue;
  const file = init.arguments[0].value;
  if (!file.startsWith('./src/main/')) continue;
  const name = statement.declarations[0].id.properties[0].value.name;
  const text = fs.readFileSync(path.resolve(root, file), 'utf8');
  const factory = parse(text).program.body.find((node) => node.id?.name === name);
  const body = factory.body.body;
  const last = body[body.length - 1];
  const end = last.type === 'ReturnStatement' ? last.start : last.end;
  const registration = statements[index + 1];
  const call = registration.expression || registration.declarations[0].init;
  if (call.callee.name !== name) throw new Error('Missing registration for ' + name);
  parts.push(source.slice(offset, statement.start));
  parts.push(
    text
      .slice(body[0].end, end)
      .replace(/^ {2}/gm, '')
      .replace(/\bruntime\./g, '')
  );
  offset = registration.end;
  const controller = registration.declarations?.[0].id.name;
  if (controller && statements[index + 2].declarations?.[0].init.name === controller) {
    offset = statements[index + 2].end;
  }
}
parts.push(source.slice(offset));
module.exports = parts.join('\n');
