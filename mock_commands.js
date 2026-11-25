mock('https://sample.com/api/orders', { errorCode: 'AAA', errorMessage: 'Limit exceeded' }, 500);

//show list of mocks, need to add s after mock
mocks();

togglemock(false); //turn off mocking
togglemock(true); //turn on mocking
togglemock(); //toggle mocking on/off

unmock('https://sample.com/api/orders'); //remove a specific mock
unmock(); //remove all mocks
