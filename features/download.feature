Feature: Download source data
  The project should download configured public procurement sources safely and idempotently.

  Scenario: Downloading a configured CSV source writes the raw file and manifest
    Given a temporary project with a configured CSV source
    When I run the downloader
    Then the download should succeed
    And the raw CSV file should exist
    And the manifest should record the source metadata

  Scenario: Re-running the downloader skips unchanged source data
    Given a temporary project with a configured CSV source
    When I run the downloader
    And I run the downloader again
    Then the second download should be skipped as unchanged

  Scenario: Downloading changed data upserts the canonical raw dataset
    Given a temporary project with a configured CSV source
    When I run the downloader
    And the configured source has one changed tender and one new tender
    And I run the downloader again
    Then the canonical raw CSV should contain the changed and new tenders

  Scenario: Download failure can use an existing local file
    Given a temporary project with a configured CSV source
    When I run the downloader
    And the configured source becomes unavailable
    And I run the downloader again
    Then the download should succeed using the local raw file

  Scenario: Download failure stops when no local file exists
    Given a temporary project with an unavailable CSV source
    When I run the downloader
    Then the download should fail
    And the failure should mention the configured source
