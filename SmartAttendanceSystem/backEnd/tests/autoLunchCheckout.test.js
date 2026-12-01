const test = require('node:test');
const assert = require('node:assert/strict');
const Attendance = require('../models/Attendance');
const ShiftSettings = require('../models/ShiftSettings');
const { runAutoLunchCheckout } = require('../jobs/autoLunchCheckout');
const { createAddisAbabaDateTime } = require('../utils/ethiopianTime');

const shift = {
  startHour: 8,
  startMinute: 30,
  endHour: 17,
  endMinute: 30,
  afterLunchEndHour: 17,
  afterLunchEndMinute: 30,
  lunchEnabled: true,
  lunchStartHour: 12,
  lunchStartMinute: 30,
  timeZone: 'Africa/Addis_Ababa',
};

test('auto lunch checkout catches up after lunch and records the scheduled time', async () => {
  const originalFindOneAndUpdate = ShiftSettings.findOneAndUpdate;
  const originalUpdateMany = Attendance.updateMany;
  let updateCall;

  ShiftSettings.findOneAndUpdate = async () => shift;
  Attendance.updateMany = async (filter, update) => {
    updateCall = { filter, update };
    return { modifiedCount: 1 };
  };

  try {
    const now = createAddisAbabaDateTime('2026-10-13', 12, 31, shift.timeZone);
    await runAutoLunchCheckout(now);

    assert.ok(updateCall);
    assert.equal(updateCall.filter.date, '2026-10-13');
    assert.equal(updateCall.filter.checkOutTime, null);
    assert.equal(updateCall.filter.afterLunchCheckIn, null);
    assert.equal(
      updateCall.update.$set.checkOutTime.getTime(),
      createAddisAbabaDateTime('2026-10-13', 12, 30, shift.timeZone).getTime(),
    );
  } finally {
    ShiftSettings.findOneAndUpdate = originalFindOneAndUpdate;
    Attendance.updateMany = originalUpdateMany;
  }
});

test('auto lunch checkout does nothing before lunch or when lunch is disabled', async () => {
  const originalFindOneAndUpdate = ShiftSettings.findOneAndUpdate;
  const originalUpdateMany = Attendance.updateMany;
  let updateCount = 0;

  ShiftSettings.findOneAndUpdate = async () => shift;
  Attendance.updateMany = async () => {
    updateCount += 1;
    return { modifiedCount: 0 };
  };

  try {
    await runAutoLunchCheckout(
      createAddisAbabaDateTime('2026-10-13', 12, 29, shift.timeZone),
    );
    assert.equal(updateCount, 0);

    ShiftSettings.findOneAndUpdate = async () => ({ ...shift, lunchEnabled: false });
    await runAutoLunchCheckout(
      createAddisAbabaDateTime('2026-10-13', 12, 31, shift.timeZone),
    );
    assert.equal(updateCount, 0);
  } finally {
    ShiftSettings.findOneAndUpdate = originalFindOneAndUpdate;
    Attendance.updateMany = originalUpdateMany;
  }
});
