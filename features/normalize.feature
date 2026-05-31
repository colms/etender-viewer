Feature: Normalize source data
  The project should convert downloaded eTenders CSV rows into analysis-ready tender and award records.

  Scenario: Normalization preserves tender, budget, sector, buyer, and supplier fields
    Given a temporary project with downloaded sample eTenders CSV data
    When I run the normalizer
    Then normalization should succeed
    And the processed JSON should contain 4 tenders
    And the awarded tender should include supplier, award value, estimated value, and sector fields
    And the published tender should include estimated budget fields without inventing an award
    And the processed CSV should be written

  Scenario: Normalization merges open tender data with later award data
    Given a temporary project with open and awarded records for the same tender
    When I run the normalizer
    Then normalization should succeed
    And the open tender should be overwritten by the awarded tender

  Scenario: Normalization merges by eTenders resource ID when Tender ID is missing
    Given a temporary project with open and awarded resource ID records without tender IDs
    When I run the normalizer
    Then normalization should succeed
    And the resource ID records should merge into one awarded tender

  Scenario: Normalization preserves bid data quality distinctions
    Given a temporary project with blank and zero bid counts
    When I run the normalizer
    Then normalization should succeed
    And blank bid counts should stay missing while literal zero is preserved
