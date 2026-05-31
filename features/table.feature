Feature: Table filtering
  Tables should expose general filter behavior for numbers, dates, and text.

  Scenario: Table filters compare numbers, dates, and text consistently
    Then the table filter helpers should support numeric, date, and text operators
