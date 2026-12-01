const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const {
  MAX_ROWS,
  isSupportedEmployeeFile,
  parseCsv,
  parseEmployeeSpreadsheet,
  validateEmployeeRows,
} = require('../utils/employeeImport');
const { downloadEmployeeTemplate } = require('../controllers/employeeImportController');

const headers = [
  'employeeId',
  'firstName',
  'lastName',
  'email',
  'department',
  'position',
];

const row = (employeeId, overrides = {}) => ({
  rowNumber: 2,
  employee: {
    employeeId,
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: `${employeeId.toLowerCase()}@example.edu`,
    department: 'IT',
    position: 'Analyst',
    ...overrides,
  },
});

const asXlsxBuffer = (rows) => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Employees');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
};

const emptyQuery = (result = []) => ({
  select() { return this; },
  lean: async () => result,
});

const validationModels = () => ({
  Employee: {
    find: (query) => emptyQuery(query['faceEncoding.0'] ? [] : []),
  },
  User: {
    find: (query) => emptyQuery(query['faceDescriptor.0'] ? [] : []),
  },
  Department: {
    find: () => emptyQuery([{ name: 'IT' }]),
  },
});

test('parses CSV and XLSX employee files using the same header contract', () => {
  const csv = Buffer.from([
    `\uFEFF${headers.join(',')}`,
    'EMP001,Ada,Lovelace,ada@example.edu,IT,Analyst',
    'EMP002,Grace,Hopper,grace@example.edu,IT,Engineer',
  ].join('\r\n'));
  const spreadsheet = asXlsxBuffer([
    headers,
    ['EMP002', 'Grace', 'Hopper', 'grace@example.edu', 'IT', 'Engineer'],
  ]);

  const csvRows = parseCsv(csv);
  assert.equal(csvRows.length, 2);
  assert.equal(csvRows[0].employee.employeeid, 'EMP001');
  assert.equal(csvRows[1].employee.employeeid, 'EMP002');
  assert.deepEqual(parseEmployeeSpreadsheet(spreadsheet), [{
    rowNumber: 2,
    employee: Object.fromEntries(headers.map((header, index) => [
      header.toLowerCase(),
      ['EMP002', 'Grace', 'Hopper', 'grace@example.edu', 'IT', 'Engineer'][index],
    ])),
  }]);
});

test('employee import accepts only CSV and XLSX filename extensions', () => {
  assert.equal(isSupportedEmployeeFile('employees.csv'), true);
  assert.equal(isSupportedEmployeeFile('employees.XLSX'), true);
  assert.equal(isSupportedEmployeeFile('employees.xls'), false);
  assert.equal(isSupportedEmployeeFile('employees.xlsx.exe'), false);
});

test('downloads an XLSX template with the required employee columns', () => {
  const res = {
    headers: {},
    body: null,
    set(headersToSet) {
      this.headers = headersToSet;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
  };

  downloadEmployeeTemplate({}, res);

  assert.match(res.headers['Content-Disposition'], /\.xlsx"/);
  const workbook = XLSX.read(res.body, { type: 'buffer' });
  const values = XLSX.utils.sheet_to_json(workbook.Sheets.Employees, { header: 1 });
  assert.deepEqual(values[0], [
    'employeeId',
    'firstName',
    'lastName',
    'email',
    'phone',
    'department',
    'position',
    'gender',
    'dateOfBirth',
    'address',
    'status',
  ]);
});

test('rejects missing and duplicate headers and spreadsheets above the row limit', () => {
  assert.throws(
    () => parseEmployeeSpreadsheet(asXlsxBuffer([['employeeId', 'firstName']])),
    /Missing required columns:/,
  );
  assert.throws(
    () => parseEmployeeSpreadsheet(asXlsxBuffer([
      [...headers, 'first_name'],
      ['EMP001', 'Ada', 'Lovelace', 'ada@example.edu', 'IT', 'Analyst', 'Other'],
    ])),
    /Duplicate column headings: firstname/,
  );

  const oversizedRows = [headers, ...Array.from({ length: MAX_ROWS + 1 }, (_, index) => [
    `EMP${index}`,
    'Ada',
    'Lovelace',
    `ada${index}@example.edu`,
    'IT',
    'Analyst',
  ])];
  assert.throws(
    () => parseEmployeeSpreadsheet(asXlsxBuffer(oversizedRows)),
    /at most 1000 employee rows/,
  );
});

test('validates required fields, email format, duplicate IDs, and departments', async () => {
  const models = validationModels();
  const rows = [
    row('DUP001', { email: 'not-an-email' }),
    row('DUP001', { email: 'second@example.edu' }),
    row('MISS001', { firstName: '' }),
    row('DEPT001', { department: 'Unknown' }),
  ];

  const result = await validateEmployeeRows(rows, models);

  assert.ok(result[0].errors.includes('Email address is invalid.'));
  assert.ok(result[0].errors.includes('Employee ID is duplicated in this file.'));
  assert.ok(result[1].errors.includes('Employee ID is duplicated in this file.'));
  assert.ok(result[2].errors.includes('First name is required.'));
  assert.ok(result[3].errors.includes('Department does not exist.'));
});

test('rejects employee IDs and emails already present in the database', async () => {
  const models = {
    Employee: {
      find: (query) => emptyQuery(
        query['faceEncoding.0'] ? [] : [{ employeeId: 'EXIST001', email: 'existing@example.edu' }],
      ),
    },
    User: {
      find: (query) => emptyQuery(query['faceDescriptor.0'] ? [] : []),
    },
    Department: { find: () => emptyQuery([{ name: 'IT' }]) },
  };
  const result = await validateEmployeeRows([
    row('EXIST001'),
    row('NEW001', { email: 'existing@example.edu' }),
  ], models);

  assert.ok(result[0].errors.includes('Employee ID already exists.'));
  assert.ok(result[1].errors.includes('Email already exists.'));
});

test('an invalid row face descriptor does not block a valid employee row', async () => {
  const descriptor = Array(128).fill(0);
  const rows = [
    row('INVALID1', { email: 'invalid', faceEncoding: descriptor }),
    row('VALID001', { faceEncoding: descriptor }),
  ];

  const result = await validateEmployeeRows(rows, validationModels());

  assert.equal(result[0].valid, false);
  assert.equal(result[1].valid, true);
});

test('flags both otherwise-valid rows that reuse a face descriptor', async () => {
  const descriptor = Array(128).fill(0);
  const result = await validateEmployeeRows([
    row('FACE001', { faceEncoding: descriptor }),
    row('FACE002', { faceEncoding: descriptor }),
  ], validationModels());

  assert.equal(result.every(({ valid }) => !valid), true);
  assert.equal(result.every(({ errors }) => errors.includes('This face is already registered.')), true);
});
