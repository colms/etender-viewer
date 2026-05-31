Feature: Serve the local dashboard
  The project should expose a static dashboard that reads local processed data.

  Scenario: Serving the dashboard returns the app shell and processed indexes
    Given a temporary project with built dashboard data
    When I start the local dashboard server
    Then the dashboard page should be available
    And the dashboard script should be available
    And the dashboard script should include company and buyer navigation
    And the dashboard should load Plotly and resize charts on tab changes
    And the dashboard should include explorer bid columns and category mix fallback
    And the server should expose a tender document resolver endpoint
    And the contract insights data should be available through the server
    And the summary data should be available through the server
