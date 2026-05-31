Feature: Normalize source data
  The project should convert downloaded eTenders CSV rows into analysis-ready tender and award records.

  Scenario: Normalization preserves tender, budget, sector, buyer, and supplier fields
    Given a temporary project with downloaded sample eTenders CSV data
    When I run the normalizer
    Then normalization should succeed
    And the processed JSON should contain 3 tenders
    And the awarded tender should include supplier, award value, estimated value, and sector fields
    And the published tender should include estimated budget fields without inventing an award
    And the processed CSV should be written
