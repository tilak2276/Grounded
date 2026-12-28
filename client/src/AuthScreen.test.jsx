import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AuthScreen from './AuthScreen.jsx';
import { IconLogo } from './icons.jsx';

describe('AuthScreen', () => {
  it('validates email inline, toggles password visibility, and checks confirmation on register', () => {
    const api = vi.fn();
    render(<AuthScreen api={api} onAuthenticated={vi.fn()} IconLogo={IconLogo} />);

    // Inline email validation on Sign in
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bad-email' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address');
    expect(api).not.toHaveBeenCalled();

    // Password toggle
    const pwInput = screen.getByLabelText('Password');
    expect(pwInput).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(pwInput).toHaveAttribute('type', 'text');

    // Create account: strength + confirm mismatch
    fireEvent.click(screen.getByRole('tab', { name: 'Create account' }));
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'StrongPass1!' } });
    expect(screen.getByText('Strong')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'Different1!' } });
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
  });

  it('hides Create account tab when registrationEnabled is false', () => {
    render(<AuthScreen api={vi.fn()} onAuthenticated={vi.fn()} IconLogo={IconLogo} registrationEnabled={false} />);
    expect(screen.queryByRole('tab', { name: 'Create account' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });
});
