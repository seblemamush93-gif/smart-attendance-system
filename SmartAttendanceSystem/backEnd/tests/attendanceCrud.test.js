const test = require('node:test');
const assert = require('node:assert/strict');
const Attendance = require('../models/Attendance');
const { updateAttendance } = require('../controllers/attendanceCrudController');

const responseMock = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test('attendance corrections synchronize check-in and check-out aliases with canonical timestamps', async () => {
  const originalFindById = Attendance.findById;
  const originalFindByIdAndUpdate = Attendance.findByIdAndUpdate;
  let receivedUpdates;
  const before = {
    _id: '507f191e810c19729de860ea',
    employeeId: 'EMP001',
    date: '2026-10-10',
    status: 'Present',
    checkIn: null,
    checkOut: null,
  };
  const after = { ...before };

  Attendance.findById = async () => before;
  Attendance.findByIdAndUpdate = async (_id, updates) => {
    receivedUpdates = updates;
    Object.assign(after, updates);
    return after;
  };

  try {
    const res = responseMock();
    await updateAttendance({
      params: { id: before._id },
      body: { checkIn: '2026-10-10T08:30:00.000Z', checkOut: null },
    }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(receivedUpdates.checkIn, '2026-10-10T08:30:00.000Z');
    assert.equal(receivedUpdates.checkInTime, '2026-10-10T08:30:00.000Z');
    assert.equal(receivedUpdates.checkOut, null);
    assert.equal(receivedUpdates.checkOutTime, null);
  } finally {
    Attendance.findById = originalFindById;
    Attendance.findByIdAndUpdate = originalFindByIdAndUpdate;
  }
});
