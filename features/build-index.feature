Feature: Build analysis indexes
  The project should precompute dashboard-friendly aggregates from normalized tenders.

  Scenario: Building indexes summarizes tenders, budgets, awards, companies, categories, and buyers
    Given a temporary project with downloaded sample eTenders CSV data
    And I run the normalizer
    When I run the index builder
    Then the index build should succeed
    And the summary index should include tender and award totals
    And the category index should include tender budget and supplier award share
    And the company index should allocate supplier award value
    And the buyer index should include tender and supplier breakdowns
    And the explorer indexes should preserve bid counts and category mix inputs
    And the contract insights index should include bid competitiveness metrics
    And the SME treemap hierarchy should fully cover displayed parent values
    And the built indexes should have internally consistent totals

  Scenario: Building indexes keeps complete sortable low-competition rows
    Given a temporary project with many low competition tenders
    And I run the normalizer
    When I run the index builder
    Then the index build should succeed
    And the low competition insight indexes should not be capped
